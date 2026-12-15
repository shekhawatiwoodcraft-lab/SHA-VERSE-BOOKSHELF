import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { afterEach, describe, expect, it } from "vitest";
import PublicHome from "./PublicHome";

describe("PublicHome", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
  });

  it("mentions that Audiobook Narration & Translation are currently under construction", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <HelmetProvider>
          <MemoryRouter initialEntries={["/"]}>
            <PublicHome />
          </MemoryRouter>
        </HelmetProvider>,
      );
    });

    expect(container.textContent).toContain("Audiobook Narration & Translation");
    expect(container.textContent).toContain("Under Construction");
    expect(container.textContent).toContain("currently under construction");
  });
});
