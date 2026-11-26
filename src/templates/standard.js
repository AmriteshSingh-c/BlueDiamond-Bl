import blImage from "../outline_page.jpg";
import attachedImage from "../Attached Sheet_page-0001.jpg";

// A page is 21cm x 29.7cm = 793.7 x 1122.5 CSS pixels. Every position below is
// in those pixels, measured from the top-left of the page, and describes the box
// a value is printed in: { x, y, w, h }.
//
// These boxes were derived from the scanned forms themselves: each one lies
// inside the printed cell it belongs to (below that cell's label) and stops at
// the cell's border. src/__tests__/layout.test.js re-checks this against the
// cell borders measured from the scans, so a box can never drift into a
// neighbouring cell again.
export const PAGE_W = 793.7;
export const PAGE_H = 1122.5;

const SIGNATURE = { x: 552, y: 930, w: 160, h: 85 };
// The admin's signature and stamp pictures are drawn on an area as big as their slot plus
// this fraction on every side, so the two can be moved over each other (overlapped) and a
// little outside their slot. Stored pictures are always made for this padded area.
export const SIGN_PAD = 0.5;
export const paddedBox = (b) => ({
  x: b.x - b.w * SIGN_PAD,
  y: b.y - b.h * SIGN_PAD,
  w: b.w * (1 + 2 * SIGN_PAD),
  h: b.h * (1 + 2 * SIGN_PAD),
});
// The red "Approved" stamp that the admin's approval prints (hidden by the "Hide stamp" toggle).
const APPROVAL = { x: 604, y: 968, w: 150, h: 40 };

export const STANDARD_TEMPLATE = {
  id: "standard",
  name: "Standard MTD B/L",
  builtIn: true,
  pages: {
    bl: {
      image: blImage,
      // Covers the pre-printed "NON-NEGOTIABLE" when a Draft/Original stamp is chosen.
      stamp: { x: 580, y: 19, w: 150, h: 18 },
      signature: SIGNATURE,
      approval: APPROVAL,
      fields: {
        MTDNo: { x: 554, y: 45, w: 198, h: 13 },
        ShipmentRef: { x: 554, y: 68, w: 198, h: 13 },
        Consignor: { x: 20, y: 72, w: 360, h: 59 },
        Consignee: { x: 20, y: 157, w: 360, h: 58 },
        NotifyParty: { x: 20, y: 239, w: 360, h: 59 },
        PlaceOfAcceptance: { x: 20, y: 323, w: 173, h: 13 },
        DateOfAcceptance: { x: 209, y: 323, w: 172, h: 13 },
        PortOfLoading: { x: 20, y: 361, w: 173, h: 12 },
        PortOfDischarge: { x: 209, y: 361, w: 172, h: 12 },
        VesselVoyage: { x: 20, y: 399, w: 360, h: 13 },
        PlaceOfDelivery: { x: 20, y: 437, w: 173, h: 13 },
        DateOfDelivery: { x: 209, y: 437, w: 172, h: 13 },
        ModeOfTransport: { x: 397, y: 437, w: 173, h: 13 },
        Route: { x: 586, y: 437, w: 172, h: 13 },
        // The five cargo columns share one top edge so that line N of every
        // column prints on the same row.
        ContainerNo: { x: 20, y: 488, w: 110, h: 340 },
        Marks: { x: 135, y: 488, w: 135, h: 340 },
        Description: { x: 285, y: 488, w: 260, h: 340 },
        GrossWeight: { x: 555, y: 488, w: 125, h: 340 },
        Measurement: { x: 685, y: 488, w: 72, h: 340 },
        DeliveryAgent: { x: 20, y: 872, w: 360, h: 77 },
        FreightAmount: { x: 397, y: 872, w: 128, h: 18 },
        NumberOfBl: { x: 541, y: 874, w: 76, h: 16 },
        PlaceAndDate: { x: 631, y: 873, w: 126, h: 17 },
        FreightPayable: { x: 397, y: 930, w: 128, h: 18 },
      },
    },
    attached: {
      image: attachedImage,
      signature: SIGNATURE,
      approval: APPROVAL,
      // "PAGE n OF N": {n} and {total} are replaced per attached sheet (n of the number of sheets).
      statics: [
        { x: 663, y: 59.4, text: "{n}" },
        { x: 690, y: 59.4, text: "{total}" },
      ],
      fields: {
        MTDNo: { x: 120, y: 78.5, w: 350, h: 13 },
        PortOfLoading: { x: 120, y: 116.4, w: 350, h: 13 },
        PortOfDischarge: { x: 550, y: 116.4, w: 200, h: 13 },
        attachedSheetMarks: { x: 42, y: 190, w: 246, h: 850 },
        attachedSheetDescription: { x: 306, y: 190, w: 444, h: 735 },
      },
    },
  },
};

export const PAGE_KEYS = ["bl", "attached"];
export const PAGE_TITLES = { bl: "B/L page", attached: "Attached sheet" };

// A custom template only has to supply what differs: any page it leaves out
// (or any page without a scan of its own) falls back to the standard one.
export function resolveTemplate(custom) {
  if (!custom || custom.id === "standard") return STANDARD_TEMPLATE;
  const pages = {};
  PAGE_KEYS.forEach((k) => {
    const std = STANDARD_TEMPLATE.pages[k];
    const c = custom.pages && custom.pages[k];
    pages[k] = c
      ? {
          ...std,
          ...c,
          image: c.image || std.image,
          fields: c.fields || std.fields,
          statics: c.fields ? c.statics || [] : std.statics,
        }
      : std;
  });
  return { ...custom, pages };
}
