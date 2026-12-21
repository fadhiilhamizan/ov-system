import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

// next/link is replaced by a plain anchor that shows the `prefetch` it was
// given: that prop is the whole contract (null = Next's "auto" prefetch, which
// stops at loading.tsx; true = the full page, data included).
vi.mock("next/link", () => ({
  default: ({ prefetch, children, ...rest }: { prefetch?: boolean | null; children?: React.ReactNode; href: string }) => (
    <a data-prefetch={String(prefetch)} {...rest}>{children}</a>
  ),
}));

const { IntentLink, HOVER_INTENT_MS } = await import("./intent-link");

const link = () => screen.getByRole("link", { name: "Rundown" });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("IntentLink", () => {
  it("starts on the default prefetch, not a full one", () => {
    render(<IntentLink href="/rundown">Rundown</IntentLink>);
    expect(link().dataset.prefetch).toBe("null");
  });

  it("switches to a full prefetch once the pointer RESTS on it", () => {
    render(<IntentLink href="/rundown">Rundown</IntentLink>);
    fireEvent.mouseEnter(link());
    act(() => vi.advanceTimersByTime(HOVER_INTENT_MS - 1));
    expect(link().dataset.prefetch).toBe("null");
    act(() => vi.advanceTimersByTime(1));
    expect(link().dataset.prefetch).toBe("true");
  });

  it("does nothing when the pointer only sweeps past", () => {
    render(<IntentLink href="/rundown">Rundown</IntentLink>);
    fireEvent.mouseEnter(link());
    fireEvent.mouseLeave(link());
    act(() => vi.advanceTimersByTime(HOVER_INTENT_MS * 3));
    expect(link().dataset.prefetch).toBe("null");
  });

  it("prefetches at once on keyboard focus and on touch", () => {
    render(
      <>
        <IntentLink href="/rundown">Rundown</IntentLink>
        <IntentLink href="/tasks">Tasks</IntentLink>
      </>,
    );
    fireEvent.focus(link());
    fireEvent.touchStart(screen.getByRole("link", { name: "Tasks" }));
    expect(link().dataset.prefetch).toBe("true");
    expect(screen.getByRole("link", { name: "Tasks" }).dataset.prefetch).toBe("true");
  });

  it("keeps the caller's own handlers and an explicit prefetch={false}", () => {
    const onMouseEnter = vi.fn();
    render(<IntentLink href="/rundown" prefetch={false} onMouseEnter={onMouseEnter}>Rundown</IntentLink>);
    fireEvent.mouseEnter(link());
    act(() => vi.advanceTimersByTime(HOVER_INTENT_MS));
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
    expect(link().dataset.prefetch).toBe("false");
  });
});
