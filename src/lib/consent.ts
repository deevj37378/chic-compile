import { getMeta, setMeta } from "./closet/db";

/** Raise this when what happens to people's photos changes: everyone is asked again. 2: Clothsy keeps photos 90 days and trains on them. */
const PHOTO_CONSENT = 2;

export const hasPhotoConsent = async () => (await getMeta<number>("photo-consent").catch(() => 0)) === PHOTO_CONSENT;
export const givePhotoConsent = () => setMeta("photo-consent", PHOTO_CONSENT);
