// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { SpecText } from "../../src/web/components/parts/SpecText";

it.each([
  ["22k \u2126", "22k Ω"],
  ["22kΩ", "22kΩ"],
  ["1m\u2126 / 2MΩ", "1mΩ / 2MΩ"],
  ["22k и", "22k и"],
  ["47uF", "47uF"],
])("renders copyable specification text for %s", (text, expected) => {
  const { container } = render(<SpecText text={text} />);
  expect(container.textContent).toBe(expected);
  const symbols = [...container.querySelectorAll("span")];
  expect(symbols.length).toBe(expected.split("Ω").length - 1);
  for (const symbol of symbols) {
    expect(symbol.textContent).toBe("Ω");
    expect(symbol.style.fontFamily).toContain("Arial");
  }
});
