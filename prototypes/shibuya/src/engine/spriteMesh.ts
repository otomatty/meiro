import {
	DoubleSide,
	Mesh,
	MeshDepthMaterial,
	MeshLambertMaterial,
	PlaneGeometry,
	RGBADepthPacking,
	type Texture,
} from "three";

// A "sprite" here is a flat, upright plane facing the camera. Because the
// camera never rotates, the planes never need to be re-oriented.

/**
 * Upright plane whose origin is at its bottom centre (the character's feet).
 *
 * A flat plane lit as a flat wall looks wrong: it goes dark whenever a lamp is
 * beside it. So its normals are tilted upwards (the sun lights a sprite about
 * as strongly as the ground it stands on) and fanned out to the left and right
 * (a lamp or fire to one side lights that side, as it would a rounded body).
 */
export function createSpriteGeometry(width: number, height: number): PlaneGeometry {
	const geometry = new PlaneGeometry(width, height);
	geometry.translate(0, height / 2, 0);
	const positions = geometry.getAttribute("position");
	const normals = geometry.getAttribute("normal");
	for (let i = 0; i < normals.count; i++) normals.setXYZ(i, Math.sign(positions.getX(i)) * 0.5, 0.6, 0.8);
	normals.needsUpdate = true;
	return geometry;
}

interface SpriteMaterials {
	material: MeshLambertMaterial;
	/** Lets the sprite cast a shadow shaped like its opaque pixels, not like the whole plane. */
	depthMaterial: MeshDepthMaterial;
}

export function createSpriteMaterials(texture: Texture): SpriteMaterials {
	return {
		material: new MeshLambertMaterial({ map: texture, alphaTest: 0.5, side: DoubleSide }),
		depthMaterial: new MeshDepthMaterial({ map: texture, alphaTest: 0.5, depthPacking: RGBADepthPacking }),
	};
}

export function createSpriteMesh(geometry: PlaneGeometry, materials: SpriteMaterials): Mesh {
	const mesh = new Mesh(geometry, materials.material);
	mesh.customDepthMaterial = materials.depthMaterial;
	mesh.castShadow = true;
	mesh.receiveShadow = true;
	return mesh;
}
