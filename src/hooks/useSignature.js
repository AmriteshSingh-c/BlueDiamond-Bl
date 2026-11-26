import { sharedImageHook } from "./sharedImage";
import { subscribeSignature } from "../services/settings";

// The admin's signature picture (a data URL, or null).
export const useSignature = sharedImageHook(subscribeSignature, "signature");
