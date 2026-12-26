// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SessionGate } from "../../src/web/components/SessionGate";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(request: ReturnType<typeof vi.fn>) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  await act(async () => {
    render(<SessionGate>{role => <span>{role}</span>}</SessionGate>);
  });
}

const success = () => Response.json({data:{role:"viewer"}});

it("recovers after a network error without a reload", async () => {
  const request = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(success());
  await mount(request);
  expect(screen.queryByText("viewer")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("viewer")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
});

it("bounds timeout retries and supports manual recovery", async () => {
  const request = vi.fn().mockRejectedValue(new DOMException("timeout","TimeoutError"));
  await mount(request);
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(request).toHaveBeenCalledTimes(3);
  request.mockResolvedValueOnce(success());
  await act(async () => { fireEvent.click(screen.getByRole("button",{name:"再試行"})); });
  expect(screen.getByText("viewer")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(4);
});

it.each([401,403,500,200])("does not retry HTTP errors or invalid roles (%i)", async status => {
  const request = vi.fn().mockResolvedValue(Response.json({data:{role:"unknown"}},{status}));
  await mount(request);
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(request).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button",{name:"再試行"})).toBeTruthy();
  expect(screen.queryByText("unknown")).toBeNull();
});

it("cancels pending retries on unmount", async () => {
  const request = vi.fn().mockRejectedValue(new TypeError("offline"));
  await mount(request);
  cleanup();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(request).toHaveBeenCalledTimes(1);
});
