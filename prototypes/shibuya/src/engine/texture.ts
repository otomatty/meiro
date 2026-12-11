import { NearestFilter, SRGBColorSpace, Texture } from "three";

// Pixel art must be magnified with nearest-neighbour filtering, which keeps
// every pixel crisp however close the camera gets.

/** Texture for a sprite or sprite sheet (no mipmaps, so frames never bleed into each other). */
export function spriteTexture(image: HTMLImageElement): Texture {
	const texture = new Texture(image);
	texture.colorSpace = SRGBColorSpace;
	texture.magFilter = NearestFilter;
	texture.minFilter = NearestFilter;
	texture.generateMipmaps = false;
	texture.needsUpdate = true;
	return texture;
}
