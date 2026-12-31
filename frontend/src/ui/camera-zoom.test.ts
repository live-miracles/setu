import { cameraZoomRange, zoomLabel, zoomToApply } from "./camera-zoom";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function runCameraZoomAssertions(): void {
  assert(cameraZoomRange(undefined) === null, "no capabilities, no zoom");
  assert(cameraZoomRange({}) === null, "a camera without zoom offers none");
  assert(
    cameraZoomRange({ zoom: { min: 1, max: 1 } }) === null,
    "a fixed zoom is none",
  );

  const phone = cameraZoomRange({ zoom: { min: 1, max: 8, step: 0.1 } })!;
  assert(
    zoomToApply(phone, null) === 2,
    "a scan starts at twice the normal view",
  );
  assert(zoomToApply(phone, 5) === 5, "the chosen zoom is kept");
  assert(zoomToApply(phone, 20) === 8, "the chosen zoom stays in range");
  assert(zoomLabel(phone, 2) === "2.0×", "the zoom is shown as a factor");

  const wide = cameraZoomRange({ zoom: { min: 0.5, max: 4 } })!;
  assert(
    zoomToApply(wide, null) === 2,
    "a wide lens does not lower the starting zoom",
  );

  const percent = cameraZoomRange({ zoom: { min: 100, max: 500, step: 1 } })!;
  assert(
    zoomToApply(percent, null) === 200,
    "percent cameras start at twice too",
  );
  assert(zoomLabel(percent, 200) === "2.0×", "percent is shown as a factor");

  const small = cameraZoomRange({ zoom: { min: 1, max: 1.5 } })!;
  assert(
    zoomToApply(small, null) === 1.5,
    "the start never passes the maximum",
  );
}
