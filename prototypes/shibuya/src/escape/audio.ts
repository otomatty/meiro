import { DAWN } from "../shared/escape/rules.ts";

export class EscapeAudio {
	private context?: AudioContext;
	private volume?: GainNode;
	private drone?: OscillatorNode;
	private droneVolume?: GainNode;
	private footAt = 0;
	private heartAt = 0;
	private muted = false;

	enable(): void {
		if (!this.context) {
			const context = new AudioContext();
			const volume = context.createGain();
			const drone = context.createOscillator();
			const droneVolume = context.createGain();
			this.context = context;
			this.volume = volume;
			this.drone = drone;
			this.droneVolume = droneVolume;
			volume.gain.value = this.muted ? 0 : 0.34;
			droneVolume.gain.value = 0;
			drone.type = "sine";
			drone.frequency.value = 41;
			drone.connect(droneVolume).connect(volume).connect(context.destination);
			drone.start();
		}
		if (this.context.state === "suspended") void this.context.resume().catch(() => null);
	}

	toggleMute(): void {
		this.muted = !this.muted;
		if (this.context && this.volume) {
			this.volume.gain.setTargetAtTime(this.muted ? 0 : 0.34, this.context.currentTime, 0.04);
		}
	}

	private tone(
		frequency: number,
		end: number,
		seconds: number,
		volume: number,
		delay = 0,
		type: OscillatorType = "sine",
	): void {
		const { context, volume: output } = this;
		if (!context || !output || context.state !== "running") return;
		const time = context.currentTime + delay;
		const oscillator = context.createOscillator();
		const envelope = context.createGain();
		oscillator.type = type;
		oscillator.frequency.setValueAtTime(frequency, time);
		oscillator.frequency.exponentialRampToValueAtTime(end, time + seconds);
		envelope.gain.setValueAtTime(0.0001, time);
		envelope.gain.exponentialRampToValueAtTime(Math.max(volume, 0.0001), time + 0.012);
		envelope.gain.exponentialRampToValueAtTime(0.0001, time + seconds);
		oscillator.connect(envelope).connect(output);
		oscillator.start(time);
		oscillator.stop(time + seconds);
	}

	update(minutes: number, active: boolean, distance: number, moving: boolean): void {
		const { context, drone, droneVolume } = this;
		if (!context || !drone || !droneVolume || context.state !== "running") return;
		const now = context.currentTime;
		drone.frequency.setTargetAtTime(41 + (13 * minutes) / DAWN, now, 0.3);
		droneVolume.gain.setTargetAtTime(active ? 0.075 : 0, now, 0.12);
		if (!active) return;
		if (moving && distance < 32 && now >= this.footAt) {
			this.tone(98, 34, 0.15, 0.16 * (1 - distance / 32), 0, "triangle");
			this.footAt = now + 0.4;
		}
		if (distance <= 6 && now >= this.heartAt) {
			this.tone(70, 42, 0.14, 0.22);
			this.tone(62, 37, 0.13, 0.14, 0.15);
			this.heartAt = now + 0.58 + distance * 0.045;
		}
	}

	key(): void {
		this.tone(294, 294, 0.36, 0.13);
		this.tone(440, 440, 0.32, 0.11, 0.1);
	}

	caught(): void {
		this.tone(97, 34, 0.55, 0.28, 0, "triangle");
	}

	reveal(): void {
		this.tone(173, 158, 0.28, 0.14, 0, "triangle");
		this.tone(184, 199, 0.24, 0.12, 0, "triangle");
	}
}
