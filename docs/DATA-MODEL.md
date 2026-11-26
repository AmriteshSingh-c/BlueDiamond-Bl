# Data model v2 (target)

Single source of truth for the rules, the services, the migration and the tests.
Free Spark plan: Firestore + e-mail/password Auth only.

## users/{uid}
`{ email (lower-case string), role: "admin" | "user", active: bool, mustChangePassword: bool, createdBy: uid string, createdAt }`
- Created/changed by the admin only. A person may only set their own `mustChangePassword` to false.
- The admin may change another person's `role` and `active`, never their own.
- No profile, or `active == false` => no access to anything else.

## bldraft/{ownerUid}__{jobId}
`jobId` = Job No with "/" replaced by "%2F" (never "." / ".." / "__x__"). `ownerUid` in the id is where the document was CREATED; the field `ownerUid` is the CURRENT owner and may change on a transfer (so the id prefix can differ from the field later).

Content fields (strings unless noted), written by the owner:
JobNo, Consignor, Consignee, NotifyParty, MTDNo, ShipmentRef, PlaceOfAcceptance, DateOfAcceptance, PortOfLoading, PortOfDischarge, VesselVoyage, PlaceOfDelivery, DateOfDelivery, ModeOfTransport, Route, ContainerNo, Marks, Description, GrossWeight, Measurement, DeliveryAgent, FreightAmount, NumberOfBl, PlaceAndDate, FreightPayable,
attachedSheetMarks, attachedSheetDescription (legacy mirrors of sheet 1),
attachedSheets: list of `{ id (number or string), marks (string), description (string) }`,
typeText: "" | "bl" | "original", showSignature: bool, showStamp: bool,
templateId (optional string, <= 80 chars): id of the print layout `bltemplates/{id}` chosen for this B/L; absent or unknown = the built-in Standard layout.

System fields:
- jobKey = JobNo.trim().lower()  (search key)
- ownerUid, ownerEmail (current owner), lastEdited (e-mail of the last staff editor)
- sign: "true" | "false" (strings; old data may hold booleans, readers accept both, writers write strings)
- status: absent | "pending" | "approved" | "revision_requested"
- approvedBy (e-mail), approvedAt (ISO string), revisionComment, revisionAssignedTo (uid)
- createdAt, updatedAt (timestamps or ISO strings)

Permissions:
- Read/list: the admin; or the CURRENT owner (queries must filter `ownerUid == uid`).
- `templateId` is content: staff may set/change it while the B/L is unsigned and not approved (same lock as every content field); the admin can never change it.
- Staff (role user, active): create with `ownerUid == own uid`, `sign == "false"`, `lastEdited == own e-mail`, id starting with their uid + "__"; update only while `sign` is not true, never changing ownerUid/ownerEmail/JobNo/jobKey/approved*/revision*/sign/signedBy/signedAt; allowed `status` values on a staff write: "pending" (re-submit after a revision). No delete.
- Admin: update only `sign, signedBy, signedAt, status, approvedBy, approvedAt, revisionComment, revisionAssignedTo, ownerUid, ownerEmail, updatedAt`. Signing requires `signedBy == own e-mail`. A new `ownerUid` must belong to an ACTIVE profile with role "user". Admin cannot create, edit content or delete.

## notifications/{id}
`{ userUid, userEmail, type: "revision", title, message, jobNo, jobId, comment, targetRoute, read: bool, createdAt, adminEmail }`
- Read/list: only the person whose uid is `userUid` (queries filter by it).
- Create: admin only (`read == false`). Update: the addressee may change only `read` to true. No delete.

## users/{uid}/lanes/{laneId}  (suggestion history, private)
`{ fields: { <FieldName>: { <valueKey>: { v, n, j, at } } }, updatedAt }`; laneId = hash of normalised consignor name + consignee name; max 20 fields. Only that person reads/writes (not even the admin).

## users/{uid}/parties/{partyId}  (private address book)
`{ key, name, text, n, j }`. Only that person.

## bltemplates/{id}  (print layouts)
`{ name (string, 1..80 chars), pages: { bl: { image?, fields, stamp?, signature?, statics? }, attached: { ... } }, updatedBy (admin's own e-mail), updatedAt }`. `image` is a JPEG data-URL scan (up to two per layout), so the document size is bounded only by Firestore's 1 MiB limit; the rules check that `pages` is a map but cannot inspect its contents. A B/L refers to a layout through its `templateId`. Replaces the former single `systemSettings/billTemplate` (removed).
- Read: any active person. Create/update/delete: admin only; no other keys than `name, pages, updatedBy, updatedAt`.

## secure/signature and secure/stamp
`{ dataUrl: string (<= 120000 chars), updatedBy, updatedAt }` each. Read: any active person. Create / update / delete: admin only (only these two ids exist under `secure`).
- Both are transparent images made for an area as big as their slot plus 50% on every side (`SIGN_PAD` in src/templates/standard.js): the signature slot is 160x85 and the approval (stamp) slot 150x40 on the standard layout. The extra margin lets the admin move the stamp over the signature (overlap) and slightly outside the printed boxes. The picture is drawn with `mix-blend-mode: multiply`, so where it has no ink the page (or the other picture) shows through; the signature is drawn above the stamp.
- The admin's size / position / rotation / paper-clean-up adjustments (Admin > Sign & stamp) are baked into the picture before saving (src/utils/signatureImage.js), so the print engine just draws it and no extra fields are needed.
- No `secure/stamp` document = the built-in red "Approved" box prints. Staff can still hide either one per B/L (`showSignature`, `showStamp`).
- `scripts/ops/upload-signature.js` wraps the existing scan in an SVG of the padded size so the old signature fits this convention.

## Removed
`user` (plain-text passwords), `appUsers`, `consignorProfiles` (shared suggestions) are deleted at the end of the migration, after the owner confirms.
