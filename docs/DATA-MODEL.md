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
typeText: "" | "bl" | "original", showSignature: bool, showStamp: bool.

System fields:
- jobKey = JobNo.trim().lower()  (search key)
- ownerUid, ownerEmail (current owner), lastEdited (e-mail of the last staff editor)
- sign: "true" | "false" (strings; old data may hold booleans, readers accept both, writers write strings)
- status: absent | "pending" | "approved" | "revision_requested"
- approvedBy (e-mail), approvedAt (ISO string), revisionComment, revisionAssignedTo (uid)
- createdAt, updatedAt (timestamps or ISO strings)

Permissions:
- Read/list: the admin; or the CURRENT owner (queries must filter `ownerUid == uid`).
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

## systemSettings/billTemplate
`{ image: data-URL string (<= 900000 chars), layout: map, updatedBy, updatedAt }`. Read: any active person. Write: admin.

## secure/signature
`{ dataUrl: string (<= 120000 chars), updatedBy, updatedAt }`. Read: any active person. Write: admin.

## Removed
`user` (plain-text passwords), `appUsers`, `consignorProfiles` (shared suggestions) are deleted at the end of the migration, after the owner confirms.
