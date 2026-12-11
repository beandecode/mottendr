import { describe, expect, it } from 'vitest';
import { initialState } from '../src/domain/seed';
import { beginSession, commitAnswer, promotePending } from '../src/domain/learning';
import { preview } from '../src/scheduler';
import { loadStoredState } from '../src/domain/migration';
import { cardRegion, touchCapable } from '../src/platform/input';
import { selectVoice, speechSource } from '../src/platform/speech';

describe('display preferences and stored state', () => {
  it('accepts stored state without a font setting and preserves their learning state', () => {
    const state = initialState();
    delete state.prefs.fontScale;
    const restored = loadStoredState(JSON.parse(JSON.stringify(state)));
    expect(restored.tasks).toEqual(state.tasks);
    expect(restored.prefs.fontScale ?? 1).toBe(1);
    state.prefs.fontScale = 1.5;
    expect(loadStoredState(JSON.parse(JSON.stringify(state))).prefs.fontScale).toBe(1.5);
  });
  it('rejects malformed or unsupported font scales on load', () => {
    for (const scale of [0, 0.84, 1.51, Infinity, null, '1.5']) {
      const state = initialState();
      Object.assign(state.prefs, { fontScale: scale });
      expect(() => loadStoredState(state)).toThrow();
    }
  });
  it('keeps the saved scale and learning progress when the typography marker is missing', () => {
    const state = initialState();
    const at = Date.now();
    beginSession(state, 'recognition', at);
    const id = state.session!.queue[0];
    commitAnswer(state, id, 'typography-exposure', at, 1000);
    state.session!.queue = [];
    promotePending(state, at + 60_001);
    const outcomes = preview(
      state.tasks.find((task) => task.id === id)!.card,
      at + 60_001,
      state.prefs.retention,
    );
    commitAnswer(state, id, 'typography-review', at + 60_001, 1500, 3, outcomes, at + 60_001);
    delete state.prefs.typographyVersion;
    state.prefs.fontScale = 1.3;
    const restored = loadStoredState(state);
    expect(restored.prefs.fontScale).toBe(1.3);
    expect(restored.prefs.typographyVersion).toBeUndefined();
    expect(restored.tasks).toEqual(state.tasks);
    expect(restored.events).toEqual(state.events);
    expect(restored.session).toEqual(state.session);
  });
  it('preserves the scale and either accepted typography marker on load', () => {
    for (const typographyVersion of [2, 3] as const) {
      const state = initialState();
      Object.assign(state.prefs, { typographyVersion, fontScale: 1.15 });
      const restored = loadStoredState(JSON.parse(JSON.stringify(state)));
      expect(restored.prefs.fontScale).toBe(1.15);
      expect(restored.prefs.typographyVersion).toBe(typographyVersion);
    }
  });
  it('rejects unknown typography versions instead of resetting their size', () => {
    for (const version of [1, 4, null, '2', '3']) {
      const state = initialState();
      Object.assign(state.prefs, { typographyVersion: version });
      expect(() => loadStoredState(state)).toThrow();
    }
  });
});

describe('card input capabilities and directional regions', () => {
  it('recognizes touch on phones and hybrid PCs without relying on their user agent', () => {
    expect(touchCapable(0, false)).toBe(false);
    expect(touchCapable(10, false)).toBe(true);
    expect(touchCapable(0, true)).toBe(true);
  });
  it('maps card edges consistently on wide and tall cards and leaves the center neutral', () => {
    for (const [w, h] of [
      [620, 420],
      [340, 600],
    ]) {
      expect(cardRegion(w * 0.05, h * 0.5, w, h)).toBe(0);
      expect(cardRegion(w * 0.95, h * 0.5, w, h)).toBe(1);
      expect(cardRegion(w * 0.5, h * 0.05, w, h)).toBe(2);
      expect(cardRegion(w * 0.5, h * 0.95, w, h)).toBe(3);
      expect(cardRegion(w * 0.5, h * 0.5, w, h)).toBeNull();
    }
    expect(cardRegion(-1, 0, 340, 600)).toBeNull();
    expect(cardRegion(0, 0, 0, 0)).toBeNull();
  });
});

describe('speech source describes the selected browser voice', () => {
  const prefs = { ...initialState().prefs, speechEngine: 'browser' as const, voice: '' };
  const voices = [
    { name: 'Thomas', lang: 'fr-FR', localService: true },
    { name: 'Online French', lang: 'fr-CA', localService: false },
  ];
  it('reports where the browser voice runs', () => {
    expect(speechSource(prefs, voices)).toEqual({
      engine: 'browser',
      location: 'device',
    });
    expect(speechSource({ ...prefs, voice: 'Online French' }, voices).location).toBe('online');
    expect(speechSource(prefs, [{ name: 'French', lang: 'fr' }]).location).toBe('unknown');
    expect(speechSource(prefs, [])).toEqual({
      engine: 'browser',
      location: 'unavailable',
    });
  });
  it('treats a stored Mac engine choice as the browser voice', () => {
    expect(speechSource({ ...prefs, speechEngine: 'mac' }, voices).engine).toBe('browser');
  });
  it('uses the same case-insensitive voice resolution for playback and provenance', () => {
    expect(selectVoice(voices, 'Online French')?.name).toBe('Online French');
    expect(selectVoice(voices, 'Unavailable voice')?.name).toBe('Thomas');
    expect(selectVoice([{ name: 'French', lang: 'FR-ca' }], '')?.name).toBe('French');
    expect(selectVoice([{ name: 'English', lang: 'en-US' }], '')).toBeUndefined();
  });
});
