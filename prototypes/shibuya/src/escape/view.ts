import {
	BoxGeometry,
	CanvasTexture,
	CircleGeometry,
	Color,
	CylinderGeometry,
	DoubleSide,
	Fog,
	Group,
	Mesh,
	MeshBasicMaterial,
	NearestFilter,
	PlaneGeometry,
	PointLight,
	RingGeometry,
	SRGBColorSpace,
	Vector3,
	type PerspectiveCamera,
} from "three";
import type { loadScene } from "../scene.ts";
import { layerHeight, type Level } from "../shared/deck.ts";
import type { Point } from "../shared/orbit.ts";
import { groundHeight, type WalkGrid } from "../shared/walk.ts";
import { shadowEnd, type EscapePlaces } from "../shared/escape/places.ts";
import { KEY_DISTANCE, KEY_PITCH, KEY_YAW, SAFETY_RADIUS, visibleDistance } from "../shared/escape/rules.ts";
import { CONTENT } from "./content.ts";

type City = NonNullable<Awaited<ReturnType<typeof loadScene>>>;
const NIGHT = "#10192b";
const SILHOUETTE_HEIGHT = 90 / 32;

function canvasArt(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("目印の絵を描けません");
	return { canvas, context };
}

function pixelTexture(canvas: HTMLCanvasElement): CanvasTexture {
	const texture = new CanvasTexture(canvas);
	texture.colorSpace = SRGBColorSpace;
	texture.minFilter = NearestFilter;
	texture.magFilter = NearestFilter;
	texture.generateMipmaps = false;
	return texture;
}

function silhouette() {
	const { canvas, context } = canvasArt(34, 90);
	context.fillStyle = "#040509";
	context.beginPath();
	for (const [x, y] of [
		[13, 0],
		[22, 0],
		[22, 3],
		[25, 3],
		[25, 16],
		[22, 16],
		[22, 21],
		[30, 24],
		[30, 32],
		[32, 32],
		[34, 64],
		[29, 64],
		[25, 41],
		[25, 63],
		[27, 90],
		[19, 90],
		[17, 66],
		[15, 90],
		[7, 90],
		[9, 60],
		[9, 42],
		[6, 65],
		[0, 65],
		[2, 31],
		[5, 31],
		[5, 25],
		[13, 21],
		[13, 16],
		[10, 16],
		[10, 4],
		[13, 4],
	] as const) {
		context.lineTo(x, y);
	}
	context.fill();
	const geometry = new PlaneGeometry(canvas.width / 32, SILHOUETTE_HEIGHT);
	geometry.translate(0, SILHOUETTE_HEIGHT / 2, 0);
	return new Mesh(geometry, new MeshBasicMaterial({ map: pixelTexture(canvas), alphaTest: 0.5 }));
}

function keyFragments(height: number, place: Point, bodyHeight: number) {
	const pieces = new Group();
	const { canvas, context } = canvasArt(80, 32);
	context.fillStyle = "#fff";
	context.fillRect(25, 13, 52, 6);
	context.fillRect(61, 18, 6, 9);
	context.fillRect(71, 18, 6, 13);
	context.beginPath();
	context.arc(16, 16, 15, 0, Math.PI * 2);
	context.fill();
	context.globalCompositeOperation = "destination-out";
	context.beginPath();
	context.arc(16, 16, 7, 0, Math.PI * 2);
	context.fill();

	const yaw = (KEY_YAW * Math.PI) / 180;
	const pitch = (KEY_PITCH * Math.PI) / 180;
	const focus = new Vector3(place.x, height + bodyHeight / 2, place.z);
	const forward = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
	const eye = focus.clone().addScaledVector(forward, KEY_DISTANCE);
	const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
	const up = forward.clone().cross(right);
	const orientation = new Group();
	orientation.position.copy(focus);
	orientation.lookAt(eye);
	const depths = [1.045, 0.98, 0.916, 0.865];
	const materials = depths.map((depth, index) => {
		const part = canvasArt(20, 32);
		part.context.drawImage(canvas, index * 20, 0, 20, 32, 0, 0, 20, 32);
		const material = new MeshBasicMaterial({ map: pixelTexture(part.canvas), color: "#82939d", alphaTest: 0.5 });
		const mesh = new Mesh(new PlaneGeometry(depth * 0.8, depth * 1.28), material);
		const center = focus
			.clone()
			.addScaledVector(right, (index - 1.5) * 0.8)
			.addScaledVector(up, 2);
		mesh.position.copy(eye).lerp(center, depth);
		mesh.quaternion.copy(orientation.quaternion);
		pieces.add(mesh);
		return material;
	});
	return {
		pieces,
		align: (aligned: boolean) => {
			for (const material of materials) material.color.set(aligned ? "#c3f0e0" : "#82939d");
		},
	};
}

function box(width: number, height: number, depth: number, color: string, x = 0, y = 0) {
	const mesh = new Mesh(new BoxGeometry(width, height, depth), new MeshBasicMaterial({ color }));
	mesh.position.set(x, y, 0);
	return mesh;
}

function placed(parent: Group, map: WalkGrid, point: Point): Group {
	const group = new Group();
	group.position.set(point.x, groundHeight(map, point), point.z);
	parent.add(group);
	return group;
}

function disk(radius: number, color: string, opacity: number) {
	const geometry = new CircleGeometry(radius, 40);
	geometry.rotateX(-Math.PI / 2);
	return new Mesh(
		geometry,
		new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, side: DoubleSide }),
	);
}

function onGround(mesh: Mesh, map: WalkGrid, point: Point, lift: number): void {
	const vertices = mesh.geometry.getAttribute("position");
	for (let index = 0; index < vertices.count; index++) {
		const x = point.x + vertices.getX(index);
		const z = point.z + vertices.getZ(index);
		vertices.setXYZ(index, x, groundHeight(map, { x, z }) + lift, z);
	}
	vertices.needsUpdate = true;
}

function sign(group: Group, kind: "board" | "clock" | "note") {
	const { canvas, context } = canvasArt(64, 40);
	context.fillStyle = "#253039";
	context.fillRect(0, 0, 64, 40);
	context.strokeStyle = "#adbab5";
	context.strokeRect(2, 2, 60, 36);
	context.fillStyle = "#d3dbcf";
	if (kind === "clock") {
		context.font = "bold 24px monospace";
		context.textAlign = "center";
		context.fillText(CONTENT.stoppedClock, 32, 29);
	} else {
		for (let row = 0; row < 3; row++) context.fillRect(12, 11 + row * 8, 40 - row * 6, 2);
	}
	const width = kind === "note" ? 0.62 : 1.35;
	const elevation = kind === "note" ? 0.8 : 1.45;
	const plate = new Mesh(new PlaneGeometry(width, width * 0.625), new MeshBasicMaterial({ map: pixelTexture(canvas) }));
	plate.position.set(0, elevation, 0.07);
	group.add(box(0.13, elevation, 0.13, "#4d5960", 0, elevation / 2), plate);
}

function groundLine(map: WalkGrid, width: number, color: string, opacity: number, lift: number, segments: number) {
	const geometry = new PlaneGeometry(1, 1, 1, segments);
	const mesh = new Mesh(
		geometry,
		new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, side: DoubleSide }),
	);
	mesh.frustumCulled = false;
	return {
		mesh,
		draw(from: Point, to: Point) {
			const dx = to.x - from.x;
			const dz = to.z - from.z;
			const length = Math.hypot(dx, dz) || 1;
			const vertices = geometry.getAttribute("position");
			for (let row = 0; row <= segments; row++) {
				for (let side = 0; side < 2; side++) {
					const across = (side - 0.5) * width;
					const x = from.x + (dx * row) / segments + (dz * across) / length;
					const z = from.z + (dz * row) / segments - (dx * across) / length;
					vertices.setXYZ(row * 2 + side, x, groundHeight(map, { x, z }) + lift, z);
				}
			}
			vertices.needsUpdate = true;
		},
	};
}

export function createEscapeView(city: City, places: EscapePlaces) {
	const { scene, walkMap, sun, sky, bodyHeight } = city;
	const fog = new Fog(NIGHT);
	scene.background = new Color(NIGHT);
	scene.fog = fog;
	sky.color.set("#b3c4e7");
	sky.groundColor.set("#536887");
	sky.intensity = 0.32;
	sun.color.set("#b6cbff");
	sun.intensity = 0.52;
	const light = new PointLight("#d9e6ff", 6, 8);
	const objects = new Group();
	scene.add(light, objects);

	for (const point of places.lamps) {
		const pool = disk(SAFETY_RADIUS, "#b59a67", 0.23);
		onGround(pool, walkMap, point, 0.06);
		objects.add(pool);
		placed(objects, walkMap, point).add(
			box(0.12, 2.55, 0.12, "#465569", 0, 1.275),
			box(0.34, 0.14, 0.34, "#d0b780", 0, 2.55),
			box(0.39, 0.08, 0.39, "#465569", 0, 2.66),
		);
	}
	const signs = (["board", "clock", "note"] as const).map((kind) => {
		const group = placed(objects, walkMap, places[kind]);
		sign(group, kind);
		return group;
	});
	const pillar = placed(objects, walkMap, places.pillar);
	const column = new Mesh(new CylinderGeometry(0.14, 0.19, 2.8, 8), new MeshBasicMaterial({ color: "#899cac" }));
	column.position.y = 1.4;
	pillar.add(column, box(0.65, 0.18, 0.22, "#b2bfbf", 0, 2.4));

	const shadow = groundLine(walkMap, 0.43, "#070b12", 0.86, 0.095, 24);
	objects.add(shadow.mesh);
	const fragments = keyFragments(groundHeight(walkMap, places.alignment), places.alignment, bodyHeight);
	objects.add(fragments.pieces);
	for (const point of places.marks) {
		const geometry = new RingGeometry(0.4, 0.7, 24);
		geometry.rotateX(-Math.PI / 2);
		const ring = new Mesh(geometry, new MeshBasicMaterial({ color: "#96adba", side: DoubleSide }));
		const center = disk(0.16, "#c2cdd1", 0.85);
		onGround(ring, walkMap, point, 0.09);
		onGround(center, walkMap, point, 0.1);
		objects.add(ring, center);
	}
	const tracks = places.marks.slice(1).map(() => {
		const line = groundLine(walkMap, 0.16, "#b9ded8", 0.88, 0.12, 24);
		objects.add(line.mesh);
		return line;
	});

	const gate = placed(objects, walkMap, places.gate);
	gate.add(
		box(0.29, 3.7, 0.4, "#8a9caf", -1.4, 1.85),
		box(0.29, 3.7, 0.4, "#8a9caf", 1.4, 1.85),
		box(3.1, 0.34, 0.4, "#a4b2c0", 0, 3.7),
	);
	const veil = new Mesh(
		new PlaneGeometry(2.5, 3.55),
		new MeshBasicMaterial({ color: "#a3b9cb", transparent: true, opacity: 0.55, depthWrite: false, side: DoubleSide }),
	);
	veil.position.y = 1.77;
	gate.add(veil);
	const figure = silhouette();
	figure.visible = false;
	objects.add(figure);
	const projection = new Vector3();
	return {
		watched(point: Point & { level?: Level }, player: Point, sight: number, camera: PerspectiveCamera) {
			if (Math.hypot(point.x - player.x, point.z - player.z) > sight) return false;
			projection
				.set(point.x, layerHeight(walkMap, { ...point, level: point.level ?? 0 }) + SILHOUETTE_HEIGHT / 2, point.z)
				.project(camera);
			return Math.abs(projection.x) <= 1 && Math.abs(projection.y) <= 1 && Math.abs(projection.z) <= 1;
		},
		update(
			player: Point,
			groundY: number,
			minutes: number,
			distance: number,
			yaw: number,
			pursuer: (Point & { level?: Level }) | undefined,
			aligned: boolean,
			progress: readonly number[],
			open: boolean,
			fogEnd: number,
		) {
			const sight = visibleDistance(minutes);
			fog.near = Math.min(distance + sight * 0.4, fogEnd * 0.9);
			fog.far = fogEnd;
			light.position.set(player.x, groundY + 1.7, player.z);
			for (const group of signs) group.rotation.y = yaw;
			shadow.draw(places.pillar, shadowEnd(places, minutes));
			fragments.align(aligned);
			for (const [index, track] of tracks.entries()) {
				const from = places.marks[progress[index] ?? -1];
				const to = places.marks[progress[index + 1] ?? -1];
				track.mesh.visible = from !== undefined && to !== undefined;
				if (from !== undefined && to !== undefined) track.draw(from, to);
			}
			veil.visible = !open;
			figure.visible = !!pursuer;
			if (pursuer) {
				figure.position.set(pursuer.x, layerHeight(walkMap, { ...pursuer, level: pursuer.level ?? 0 }), pursuer.z);
				figure.rotation.y = yaw;
			}
		},
	};
}
