// Roles are NOT derived from e-mail addresses any more. A person's role lives in
// their profile document (users/{uid}), which only an admin can create or change
// and which the Firestore rules read on every request. These are just labels.
export const ROLE_LABEL = { admin: "Administrator", user: "Staff" };

export const homeFor = (role) => (role === "admin" ? "/admin" : "/user");
