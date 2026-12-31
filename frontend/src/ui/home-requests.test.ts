import { groupHomeRequests } from "./home-requests";

function assertNames(
  actual: Array<{ request: { Name: string } }>,
  expected: string,
  why: string,
) {
  const names = actual.map((entry) => entry.request.Name).join();
  if (names !== expected)
    throw new Error(`${why}: expected ${expected}, got ${names}`);
}

export function runHomeRequestsAssertions(): void {
  const program = (Name: string, Status: string, sessionStart = "") =>
    ({
      Id: Name,
      DisplayId: 1,
      Name,
      Status,
      sessionStart,
    }) as DashboardProgramRequest;
  const inventory = (
    Name: string,
    Status: string,
    StartDate: string,
    EndDate: string,
  ) =>
    ({
      Id: Name,
      DisplayId: 1,
      Name,
      Status,
      StartDate,
      EndDate,
    }) as DashboardInventoryRequest;

  const groups = groupHomeRequests(
    [
      program("undated", "submitted"),
      program("later", "submitted", "2999-03-05T10:00:00Z"),
      program("idea", "draft", "2999-01-01T10:00:00Z"),
    ],
    [
      inventory("soon", "submitted", "2999-03-04", "2999-03-20"),
      inventory("late", "issued", "2001-01-01", "2001-01-02"),
      inventory("later-late", "issued", "2001-01-01", "2001-01-05"),
      inventory("back-last", "issued", "2001-01-01", "2999-01-09"),
      inventory("back-first", "issued", "2001-02-01", "2999-01-02"),
    ],
  );
  assertNames(
    groups.attention,
    "late,later-late,soon,later,undated",
    "overdue equipment comes first, then submitted requests of both kinds by date",
  );
  assertNames(
    groups.out,
    "back-first,back-last",
    "equipment out is listed by its return date",
  );
  assertNames(groups.drafts, "idea", "drafts are kept apart");
}
