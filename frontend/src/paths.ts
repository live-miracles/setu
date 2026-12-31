// Route-path builders, used with <Link>/useNavigate() instead of a real
// server endpoint — every one of these is a client-side route matched in
// app.tsx's <Routes>.

export const homePath = "/";
export const profilePath = "/profile";
export const sharePath = "/share";
export const rosterPath = "/roster";
export const usersPath = "/users";
export const calendarPath = "/calendar";
export const inventoryPath = "/inventory";
export const inventoryCreatePath = "/inventory/new";
export const programsPath = "/programs";
export const programCreatePath = "/programs/new";
export const departmentsPath = "/departments";
export const inventoryTypesPath = "/inventory-types";
export const inventoryLabelsPath = "/inventory-labels";
export const blocksPath = "/blocks";
export const homeContentPath = "/home-content";
export const trashPath = "/trash";
export const cloudPath = "/cloud";

export function userPath(email: string): string {
  return `/users/${encodeURIComponent(email)}`;
}

export function departmentPath(id: string): string {
  return `/departments/${encodeURIComponent(id)}`;
}

export function inventoryTypePath(id: string): string {
  return `/inventory-types/${encodeURIComponent(id)}`;
}

// A label opens its type's details beside the Labels list; ?label marks it.
export function inventoryLabelPath(typeId: string, labelId: string): string {
  return `/inventory-labels/${encodeURIComponent(typeId)}?label=${encodeURIComponent(labelId)}`;
}

export function inventoryRequestPath(id: string): string {
  return `/inventory/${encodeURIComponent(id)}`;
}

export function programRequestPath(id: string): string {
  return `/programs/${encodeURIComponent(id)}`;
}
