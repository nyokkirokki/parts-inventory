// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PartsSearchInput } from "../../src/web/components/parts/PartsSearchInput";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("PartsSearchInput", () => {
  it("commits Japanese input only after IME composition ends", () => {
    const onValueChange = vi.fn();
    render(<PartsSearchInput value="" onValueChange={onValueChange} />);
    const input = screen.getByRole("textbox", { name: "部品を検索" });

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: "あ" } });
    fireEvent.change(input, { target: { value: "あk" } });

    expect(input).toHaveValue("あk");
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "あか" } });
    fireEvent.compositionEnd(input, { data: "か" });

    expect(input).toHaveValue("あか");
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenLastCalledWith("あか");
  });

  it("coalesces non-IME input until idle and flushes Enter immediately", () => {
    vi.useFakeTimers();
    const onValueChange = vi.fn();
    render(<PartsSearchInput value="" onValueChange={onValueChange} />);
    const input = screen.getByRole("textbox", { name: "部品を検索" });

    fireEvent.change(input, { target: { value: "a" } });
    vi.advanceTimersByTime(200);
    fireEvent.change(input, { target: { value: "abc" } });
    vi.advanceTimersByTime(399);
    expect(onValueChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onValueChange).toHaveBeenCalledTimes(1);

    expect(onValueChange).toHaveBeenCalledWith("abc");
    fireEvent.change(input, { target: { value: "abcd" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onValueChange).toHaveBeenLastCalledWith("abcd");
    vi.advanceTimersByTime(500);
    expect(onValueChange).toHaveBeenCalledTimes(2);
  });
});
