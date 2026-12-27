import type { Actor, Engine, Scene } from 'excalibur';

declare global {
  interface CompfirstSnippetContext {
    readonly actor: Actor;
    readonly scene: Scene;
    readonly engine: Engine;
  }

  interface CompfirstSnippetUpdateContext extends CompfirstSnippetContext {
    readonly delta: number;
  }
}

export {};
