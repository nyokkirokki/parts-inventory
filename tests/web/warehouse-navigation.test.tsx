// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppLayout } from "../../src/web/components/layout/AppLayout";

const label = "3D倉庫（β）";
function mount() {
  return render(<MemoryRouter initialEntries={["/parts"]}><AppLayout><p>通常の在庫画面</p></AppLayout></MemoryRouter>);
}
function mobile() {
  fireEvent.click(screen.getByRole("button", { name: "メニューを開く" }));
  return within(screen.getByRole("dialog"));
}
beforeEach(() => {
  localStorage.clear();
  // jsdom does not implement matchMedia; AppLayout reads the system theme.
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe("warehouse beta navigation", () => {
  it("shows ordinary anchors in both menus only after an authenticated true response", async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ enabled: true }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    mount();
    expect(screen.queryByText(label)).toBeNull();
    const desktop = await screen.findByText(label);
    expect(desktop.tagName).toBe("A");
    expect(desktop.getAttribute("href")).toBe("/labs/warehouse-3d/index.html");
    const mobileLink = mobile().getByRole("link", { name: label });
    expect(mobileLink.getAttribute("href")).toBe("/labs/warehouse-3d/index.html");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("/api/experiments/warehouse-3d", expect.objectContaining({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" }));
    expect(screen.getByText("通常の在庫画面")).toBeTruthy();
  });
  it.each([
    [200, '{"enabled":false}'],
    [200, '{"enabled":"true"}'],
    [200, 'not json'],
    [401, '{"enabled":true}'],
    [500, '{"enabled":true}'],
  ] as const)("hides both links on invalid/off response %s %s", async (status, body) => {
    const request = vi.fn(async () => new Response(body, { status }));
    vi.stubGlobal("fetch", request);
    mount();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const menu = mobile();
    expect(screen.queryByText(label)).toBeNull();
    expect(menu.getByRole("link", { name: "在庫一覧" })).toBeTruthy();
    expect(screen.getByText("通常の在庫画面")).toBeTruthy();
  });
  it("keeps ordinary UI usable after network failure", async () => {
    const request = vi.fn(async () => { throw new Error("network"); });
    vi.stubGlobal("fetch", request);
    mount();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(mobile().getByRole("link", { name: "在庫一覧" })).toBeTruthy();
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByText("通常の在庫画面")).toBeTruthy();
  });
  it("keeps navigation hidden while pending and aborts on unmount", () => {
    const request = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", request);
    const view = mount();
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByText("通常の在庫画面")).toBeTruthy();
    const signal = request.mock.calls[0][1].signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
