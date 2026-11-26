import { sharedImageHook } from "./sharedImage";
import { subscribeStamp } from "../services/settings";

// The admin's stamp picture (a data URL), or null: then the built-in red "Approved" box is used.
export const useStamp = sharedImageHook(subscribeStamp, "stamp");
