import {
	BlendFunction,
	BloomEffect,
	BrightnessContrastEffect,
	DepthOfFieldEffect,
	Effect,
	EffectComposer,
	EffectPass,
	HueSaturationEffect,
	RenderPass,
	SepiaEffect,
	ToneMappingEffect,
	ToneMappingMode,
	VignetteEffect,
} from "postprocessing";
import { HalfFloatType, SRGBColorSpace, Vector3, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";

/**
 * Raises colours that have fallen below black back to black.
 *
 * Deepening the contrast pushes dark colours below zero. The next effect first converts the
 * picture to linear light, which takes a power of every colour, and a power of a negative number
 * has no defined result: many graphics chips answer "not a number", which the effect after that
 * spreads to the whole pixel. Such pixels come out pure black, in hard-edged patches wherever
 * the picture is dark. (Software renderers happen to answer zero, so it does not show there.)
 */
class BlackFloorEffect extends Effect {
	constructor() {
		super(
			"BlackFloorEffect",
			`void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
				outputColor = vec4(max(inputColor.rgb, vec3(0.0)), inputColor.a);
			}`,
			{ blendFunction: BlendFunction.SRC },
		);
		// Works on the same kind of values the contrast effect hands over, so nothing is converted in between.
		this.inputColorSpace = SRGBColorSpace;
	}
}

export interface PostProcessing {
	composer: EffectComposer;
	/** World position kept in focus; everything nearer or farther blurs. */
	focus: Vector3;
	depthOfField: DepthOfFieldEffect;
	/** Adjusts glow and colour grading for the time of day (0 = day, 1 = night). */
	setNight(night: number): void;
}

/**
 * The "miniature diorama" look: a narrow band around the player stays sharp
 * while the foreground and background blur (depth of field), bright lights
 * glow (bloom), the colours are graded, and the corners darken (vignette).
 */
export function createPostProcessing(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): PostProcessing {
	// Half-float buffers keep values brighter than white, which bloom and tone mapping need.
	const composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType });
	composer.addPass(new RenderPass(scene, camera));

	const focus = new Vector3();
	const depthOfField = new DepthOfFieldEffect(camera, { focusRange: 5.5, bokehScale: 3, resolutionScale: 0.5 });
	depthOfField.target = focus;
	// Blur only what lies beyond the focus. The library also blurs what is nearer than the focus;
	// for this game the foreground should stay crisp, like the front of a stage, and only the
	// distance soften. Its shader writes the two amounts side by side; the near one is set to zero.
	const coc = depthOfField.cocMaterial;
	const both = "vec2(step(signedDistance,0.0),step(0.0,signedDistance))";
	if (coc.fragmentShader.includes(both)) {
		coc.fragmentShader = coc.fragmentShader.replace(both, "vec2(0.0,step(0.0,signedDistance))");
		coc.needsUpdate = true;
	} else {
		console.warn("The depth-of-field shader has changed; the foreground will be blurred too.");
	}

	const bloom = new BloomEffect({
		intensity: 0.6,
		luminanceThreshold: 0.95,
		luminanceSmoothing: 0.3,
		mipmapBlur: true,
		radius: 0.75,
	});
	const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
	// Colour grading: applied after tone mapping, on the final displayed colours.
	const saturation = new HueSaturationEffect();
	const contrast = new BrightnessContrastEffect();
	// A light sepia wash pulls every colour towards the same warm tone, like old film.
	const warmth = new SepiaEffect({ intensity: 0.12 });
	const vignette = new VignetteEffect({ offset: 0.22, darkness: 0.72 });

	composer.addPass(
		new EffectPass(
			camera,
			depthOfField,
			bloom,
			toneMapping,
			saturation,
			contrast,
			// Must come straight after the contrast; see BlackFloorEffect.
			new BlackFloorEffect(),
			warmth,
			vignette,
		),
	);

	const setNight = (night: number) => {
		bloom.intensity = 0.6 + night * 0.6;
		// The art is very vivid on its own, so the grade mutes it and deepens the contrast for a
		// moodier, more filmic picture. The warm wash belongs to daylight and fades out at night.
		saturation.saturation = -0.06;
		// Kept moderate: every step of contrast also swallows more of the darkest tones.
		contrast.contrast = 0.18 - night * 0.08;
		contrast.brightness = 0.02 + night * 0.03;
		warmth.blendMode.opacity.value = 0.12 * (1 - night);
	};
	setNight(0);
	return { composer, focus, depthOfField, setNight };
}
