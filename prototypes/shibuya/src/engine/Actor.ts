import { Group, type Mesh, type Texture } from "three";
import type { Facing } from "../shared/facing.ts";
import { KIT_PIXELS_PER_UNIT } from "./scale.ts";
import { createSpriteGeometry, createSpriteMaterials, createSpriteMesh } from "./spriteMesh.ts";
import { spriteTexture } from "./texture.ts";

// Character sheets: one column per facing, one row per walk frame.
const SHEET_COLUMNS = 4;
const SHEET_ROWS = 4;
const FACING_COLUMN: Record<Facing, number> = { down: 0, up: 1, left: 2, right: 3 };
const WALK_FRAMES_PER_SECOND = 8;
const IDLE_FRAMES_PER_SECOND = 3;

/** A character drawn as an animated pixel-art sprite standing in the 3D world. */
export class Actor {
	readonly object = new Group();
	facing: Facing = "down";

	private readonly texture: Texture;
	private readonly mesh: Mesh;
	private walkTime = 0;
	private idleTime = Math.random() * 10;

	/**
	 * `fidgets`: the rows of the sheet are poses of someone standing about, not steps of a walk,
	 * so they are played slowly while the character stands still.
	 */
	constructor(
		sheet: HTMLImageElement,
		private readonly fidgets = false,
	) {
		const pixelsPerUnit = KIT_PIXELS_PER_UNIT;
		// Each actor needs its own texture, because the visible frame is chosen by shifting it.
		this.texture = spriteTexture(sheet);
		this.texture.repeat.set(1 / SHEET_COLUMNS, 1 / SHEET_ROWS);
		const width = sheet.width / SHEET_COLUMNS / pixelsPerUnit;
		const height = sheet.height / SHEET_ROWS / pixelsPerUnit;
		this.mesh = createSpriteMesh(createSpriteGeometry(width, height), createSpriteMaterials(this.texture));
		this.object.add(this.mesh);
		this.showFrame(0);
	}

	/** `y`: height of the ground the character stands on. */
	setPosition(x: number, z: number, y = 0) {
		this.object.position.set(x, y, z);
	}

	update(deltaSec: number, moving: boolean) {
		if (moving) {
			this.walkTime += deltaSec;
			this.showFrame(Math.floor(this.walkTime * WALK_FRAMES_PER_SECOND) % SHEET_ROWS);
			this.mesh.scale.y = 1;
			return;
		}
		this.walkTime = 0;
		this.idleTime += deltaSec;
		if (this.fidgets) {
			this.showFrame(Math.floor(this.idleTime * IDLE_FRAMES_PER_SECOND) % SHEET_ROWS);
			return;
		}
		this.showFrame(0);
		// A slow "breathing" squash keeps idle characters from looking frozen.
		this.mesh.scale.y = 1 + Math.sin(this.idleTime * 2.2) * 0.015;
	}

	private showFrame(row: number) {
		this.texture.offset.set(FACING_COLUMN[this.facing] / SHEET_COLUMNS, 1 - (row + 1) / SHEET_ROWS);
	}
}
