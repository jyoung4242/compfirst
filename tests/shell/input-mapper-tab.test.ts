import { afterEach, describe, expect, it, vi } from "vitest";
import "../../apps/editor/modes/input-mapper/input-mapper-tab.js";

describe("<input-mapper-tab>", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("supports adding named actions and emits updated serializable config", async () => {
    const element = document.createElement("input-mapper-tab") as HTMLElement & { updateComplete: Promise<boolean> };
    const changed = vi.fn();
    element.addEventListener("config-changed", changed);
    document.body.appendChild(element);
    await element.updateComplete;

    (element.shadowRoot!.querySelector(".actions-header button") as HTMLButtonElement).click();
    await element.updateComplete;

    expect(changed).toHaveBeenCalledOnce();
    expect((changed.mock.calls[0]![0] as CustomEvent).detail.contexts[0].actions[0].name).toBe("New Action");
    expect(element.shadowRoot!.querySelector('[aria-label="Action name"]')).not.toBeNull();
  });
});
