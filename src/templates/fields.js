import { SUGGEST_KEYS } from "../utils/laneKeys";

// Every value a B/L can hold, in the order the editor shows them, grouped into
// sections. `multi` fields are text areas (several lines); the rest are one line.
// A print template (see standard.js) decides WHERE each of these is printed.
export const SECTIONS = [
  {
    id: "job",
    title: "Job",
    fields: [{ key: "JobNo", label: "Job NO" }],
  },
  {
    id: "parties",
    title: "Parties",
    note: "Consignor and Consignee are suggested from your own earlier B/Ls. Ports, vessel, notify party and the other fields are suggested only from your earlier B/Ls for this exact Consignor + Consignee pair, never from other customers.",
    fields: [
      { key: "Consignor", label: "Consignor", multi: 4 },
      { key: "Consignee", label: "Consignee", multi: 4 },
      { key: "NotifyParty", label: "Notify party", multi: 4 },
    ],
  },
  {
    id: "refs",
    title: "References",
    fields: [
      { key: "MTDNo", label: "MTD NO" },
      { key: "ShipmentRef", label: "Shipment reference" },
    ],
  },
  {
    id: "journey",
    title: "Journey",
    fields: [
      { key: "PlaceOfAcceptance", label: "Place of Acceptance" },
      { key: "DateOfAcceptance", label: "Date of Acceptance" },
      { key: "PortOfLoading", label: "Port of Loading" },
      { key: "PortOfDischarge", label: "Port of Discharge" },
      { key: "VesselVoyage", label: "Vessel & Voyage No." },
      { key: "PlaceOfDelivery", label: "Place of Delivery" },
      { key: "DateOfDelivery", label: "Date or Period of Delivery" },
      { key: "ModeOfTransport", label: "Mode / means of transport" },
      { key: "Route", label: "Route/place of transhipment" },
    ],
  },
  {
    id: "cargo",
    title: "Cargo",
    fields: [
      { key: "ContainerNo", label: "Container No.(s)", multi: 10 },
      { key: "Marks", label: "Marks and Numbers", multi: 10 },
      {
        key: "Description",
        label: "Description of goods",
        hint: "Number of packages, kinds of packages (general description of goods said to contain)",
        multi: 10,
      },
      { key: "GrossWeight", label: "Gross Weight", multi: 10 },
      { key: "Measurement", label: "Measurement", multi: 10 },
    ],
  },
  {
    id: "attached",
    title: "Attached sheet (page 2)",
    fields: [
      { key: "attachedSheetMarks", label: "Attached Marks", multi: 10 },
      { key: "attachedSheetDescription", label: "Attached Description", multi: 10 },
    ],
  },
  {
    id: "charges",
    title: "Charges & issue",
    fields: [
      { key: "DeliveryAgent", label: "Delivery agent", multi: 4 },
      { key: "FreightAmount", label: "Freight amount" },
      { key: "NumberOfBl", label: "Number of Original Bl/Mtd(s)" },
      { key: "PlaceAndDate", label: "Place and date of issue" },
      { key: "FreightPayable", label: "Freight payable" },
    ],
  },
];

export const FIELD_META = Object.fromEntries(
  SECTIONS.flatMap((s) => s.fields.map((f) => [f.key, { ...f, section: s.id }]))
);
export const FIELDS = Object.keys(FIELD_META);

// Fields that get suggestions from earlier B/Ls of the SAME consignor + consignee
// pair (see services/lanes.js). Reference numbers, dates, weights and the party
// blocks themselves are deliberately not here: they differ on every shipment (or
// have their own address-book suggestions), so suggesting them would only mislead.
export { SUGGEST_KEYS };
SUGGEST_KEYS.forEach((k) => {
  FIELD_META[k].suggest = true;
});
// Party blocks are suggested from the person's own address book.
export const PARTY_KEYS = ["Consignor", "Consignee"];
export const EMPTY_FORM = Object.fromEntries(FIELDS.map((f) => [f, ""]));
// A field is printed on a page only if the template places it there.
export const PRINTED_FIELDS = FIELDS.filter((f) => f !== "JobNo");

// Sample text used by the layout designer to show how real data will sit.
export const SAMPLE = {
  Consignor: "ACME EXPORTS PVT LTD\n12 Marine Drive, Mumbai 400001\nIndia",
  Consignee: "GLOBAL IMPORTS LLC\n88 Harbour Road, Dubai\nUAE",
  NotifyParty: "SAME AS CONSIGNEE",
  MTDNo: "MTO/DGS/2775/AUG/2025",
  ShipmentRef: "SHP-100234",
  PlaceOfAcceptance: "NHAVA SHEVA",
  DateOfAcceptance: "12-AUG-2025",
  PortOfLoading: "NHAVA SHEVA, INDIA",
  PortOfDischarge: "JEBEL ALI, UAE",
  VesselVoyage: "MSC AURORA V.0254",
  PlaceOfDelivery: "DUBAI",
  DateOfDelivery: "28-AUG-2025",
  ModeOfTransport: "SEA",
  Route: "DIRECT",
  ContainerNo: "MSCU1234567\nMSCU7654321\nTGHU1112223",
  Marks: "AS PER\nATTACHED\nSHEET",
  Description: "1200 CARTONS\nSAID TO CONTAIN\nCOTTON GARMENTS",
  attachedSheetMarks: "ACME / DUBAI\nC/NO 1-1200",
  attachedSheetDescription: "COTTON GARMENTS\nHS CODE 6109.10",
  GrossWeight: "18,450.000 KGS",
  Measurement: "58.200 CBM",
  DeliveryAgent: "GLOBAL LOGISTICS FZE\nJebel Ali Free Zone, Dubai",
  FreightAmount: "USD 1,850",
  NumberOfBl: "3 / THREE",
  PlaceAndDate: "MUMBAI 12-AUG-2025",
  FreightPayable: "DUBAI",
};

// Fields the layout designer walks through, page by page. Any other field can
// still be placed on a page by picking it from the "More fields" list.
const ATTACHED_PAGE_FIELDS = [
  "MTDNo",
  "PortOfLoading",
  "PortOfDischarge",
  "attachedSheetMarks",
  "attachedSheetDescription",
];
export const SUGGESTED = {
  bl: PRINTED_FIELDS.filter((f) => !f.startsWith("attachedSheet")),
  attached: ATTACHED_PAGE_FIELDS,
};
