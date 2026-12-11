import {
	Color,
	DataTexture,
	FloatType,
	RGFormat,
	Vector3,
	Vector4,
	type MeshLambertMaterial,
	type PerspectiveCamera,
} from "three";
import type { BuildingInfo } from "./shared/chunkFormat.ts";
import { advanceCutaway, CLEAR_FRACTION, cutawayHeight, ditherRadius, shouldCutBuilding } from "./shared/cutaway.ts";

const FRONT_CLEARANCE = 0.05;
const MAX_IDLE_SCALE = 1.015;
const BRIDGE_CUT_RADIUS = 6;
const BRIDGE_CUT_HEIGHT = 1.2;

export function buildingOcclusion(
	material: MeshLambertMaterial,
	models: readonly { bounds: BuildingInfo["bounds"]; bridge: boolean }[],
	{ width: bodyWidth, height: bodyHeight }: { width: number; height: number },
	chunkTop: number,
) {
	const body = { value: new Vector4() };
	const feet = { value: new Vector4() };
	const projected = new Vector3();
	const side = new Vector3();
	const rowWidth = Math.max(1, Math.min(models.length, 1024));
	const rows = Math.max(1, Math.ceil(models.length / rowWidth));
	const pixels = new Float32Array(rowWidth * rows * 2);
	const cutHeights = new DataTexture(pixels, rowWidth, rows, RGFormat, FloatType);
	cutHeights.needsUpdate = true;
	const cutaways = models.map(({ bounds, bridge }, index) => {
		pixels[index * 2] = chunkTop;
		pixels[index * 2 + 1] = bridge ? 1 : 0;
		return { bounds, bridge, progress: 0 };
	});
	material.onBeforeCompile = (shader) => {
		shader.uniforms["heroBody"] = body;
		shader.uniforms["heroFeet"] = feet;
		shader.uniforms["cutHeights"] = { value: cutHeights };
		shader.uniforms["cutRowWidth"] = { value: rowWidth };
		shader.uniforms["interiorColor"] = { value: new Color(0x1b1e24) };
		shader.vertexShader = shader.vertexShader
			.replace(
				"#include <common>",
				`#include <common>
				attribute uint buildingId;
				flat varying uint vBuildingId;
				varying vec3 vWorldPoint;`,
			)
			.replace(
				"#include <project_vertex>",
				`#include <project_vertex>
				vBuildingId = buildingId;
				vWorldPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>
				uniform vec4 heroBody;
				uniform vec4 heroFeet;
				uniform highp sampler2D cutHeights;
				uniform vec3 interiorColor;
				flat varying uint vBuildingId;
				varying vec3 vWorldPoint;
				uniform int cutRowWidth;
				float bayer2(vec2 cell) {
					return mod(dot(mod(cell, 2.0), vec2(2.0, 3.0)), 4.0);
				}
				float bayer4(vec2 pixel) {
					vec2 cell = floor(pixel);
					return (4.0 * bayer2(cell) + bayer2(floor(cell / 2.0)) + 0.5) / 16.0;
				}`,
			)
			.replace(
				"#include <clipping_planes_fragment>",
				`#include <clipping_planes_fragment>
				int building = int(vBuildingId);
				vec2 cutaway = texelFetch(cutHeights, ivec2(building % cutRowWidth, building / cutRowWidth), 0).rg;
				if (cutaway.g > 0.5) {
					if (vWorldPoint.y > heroFeet.y + ${BRIDGE_CUT_HEIGHT}) {
						float distanceToFeet = length(vWorldPoint.xz - heroFeet.xz);
						float overhead = 1.0 - smoothstep(${BRIDGE_CUT_RADIUS * CLEAR_FRACTION}, ${BRIDGE_CUT_RADIUS.toFixed(1)}, distanceToFeet);
						if (bayer4(gl_FragCoord.xy) < overhead) discard;
					}
				} else if (vWorldPoint.y > cutaway.r) discard;
				if (vWorldPoint.y > heroFeet.y + 0.01 && 1.0 / gl_FragCoord.w <= heroBody.z - ${FRONT_CLEARANCE}) {
					float distanceToBody = length(gl_FragCoord.xy - heroBody.xy);
					float holes = 1.0 - smoothstep(heroBody.w * ${CLEAR_FRACTION}, heroBody.w, distanceToBody);
					if (bayer4(gl_FragCoord.xy) < holes) discard;
				}`,
			)
			.replace(
				"#include <opaque_fragment>",
				`if (!gl_FrontFacing) outgoingLight = interiorColor;
				float contact = length(vWorldPoint.xz - heroFeet.xz);
				float vertical = abs(vWorldPoint.y - heroFeet.y);
				outgoingLight *= 1.0 - heroFeet.w * (1.0 - smoothstep(0.18, 0.68, contact))
					* (1.0 - smoothstep(0.04, 0.30, vertical));
				#include <opaque_fragment>`,
			);
	};

	const update = (
		camera: PerspectiveCamera,
		focus: Vector3,
		feetY: number,
		width: number,
		height: number,
		seconds: number,
	) => {
		feet.value.set(focus.x, feetY, focus.z, feet.value.w);
		const at = { x: focus.x, y: feetY, z: focus.z };
		const chestHeight = focus.y - feetY;
		for (const [index, building] of cutaways.entries()) {
			if (building.bridge) continue;
			const cut = shouldCutBuilding(camera.position, at, chestHeight, building.bounds);
			building.progress = advanceCutaway(building.progress, cut, seconds);
			const top = building.bounds.max[1];
			const limit = cutawayHeight(top, feetY, building.progress);
			// A packed roof vertex can decode just above the original building bounds.
			pixels[index * 2] = limit < top ? limit : chunkTop;
		}
		cutHeights.needsUpdate = true;
		const depth = -projected.copy(focus).applyMatrix4(camera.matrixWorldInverse).z;
		projected.copy(focus).project(camera);
		const centerX = projected.x;
		const centerY = projected.y;
		side.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(bodyWidth / 2);
		let radius = 0;
		let halfWidth = 0;
		for (const y of [feetY, feetY + bodyHeight * MAX_IDLE_SCALE]) {
			for (const sign of [-1, 1]) {
				projected.set(focus.x, y, focus.z).addScaledVector(side, sign).project(camera);
				const xPixels = ((projected.x - centerX) * width) / 2;
				const yPixels = ((projected.y - centerY) * height) / 2;
				radius = Math.max(radius, Math.hypot(xPixels, yPixels));
				halfWidth = Math.max(halfWidth, Math.abs(xPixels));
			}
		}
		body.value.set(
			(centerX * 0.5 + 0.5) * width,
			(centerY * 0.5 + 0.5) * height,
			depth,
			ditherRadius(radius, 2 * halfWidth),
		);
	};
	return {
		update,
		setContactShadow(this: void, strength: number) {
			feet.value.w = strength;
		},
		dispose() {
			cutHeights.dispose();
		},
	};
}
