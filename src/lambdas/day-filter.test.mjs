import { runInNewContext } from "node:vm";
import { transform } from "esbuild";
import { expect, it, vi } from "vitest";

// Use the shipping JSX and the same compiler as build.mjs. The change event
// should work without any pointer event, including for the "all days" option.
async function dayField(date) {
  const { readFileSync } = await vi.importActual("node:fs");
  const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const jsx = page.match(
    /<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/,
  )[1];
  const { code } = await transform(jsx, { loader: "jsx", target: "es2020" });
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (value) => [value, vi.fn()],
  };
  const ctx = {
    React,
    ReactDOM: { createRoot: () => ({ render() {} }) },
    document: { getElementById() {} },
    Date: { now: () => Date.parse(date) },
  };
  return runInNewContext(
    code + "\n({ DaySelect, currentDaySv, DAYS_SV })",
    ctx,
  );
}

it("lets keyboard users select a weekday or all lunches and marks today", async () => {
  const { DaySelect, currentDaySv, DAYS_SV } =
    await dayField("2026-12-29T12:00Z");
  const onChange = vi.fn();
  const control = DaySelect({
    value: "Måndag",
    onChange,
    options: ["Alla", ...DAYS_SV],
    today: currentDaySv(),
  });
  expect(control.type).toBe("select");
  expect(control.props.value).toBe("Måndag");
  const [options] = control.children;
  expect(options.map((opt) => opt.props.value)).toEqual(["Alla", ...DAYS_SV]);
  expect(options[2].children.join("")).toBe("Tisdag (idag)");
  for (const value of ["Tisdag", "Alla"]) {
    control.props.onChange({ target: { value } });
    expect(onChange).toHaveBeenLastCalledWith(value);
  }
});

it("does not label Monday as today on a weekend", async () => {
  const { currentDaySv } = await dayField("2026-12-26T12:00Z");
  expect(currentDaySv()).toBeNull();
});
