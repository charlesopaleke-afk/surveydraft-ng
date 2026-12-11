// First-run tour: steps and the per-account "already seen" flag. Pure so it can be unit tested.

export const TOUR_STEPS = [
  { tab: 'parcel', title: 'Welcome to SurveyDraft NG', text: 'This short tour shows where things are. It takes about a minute, and you can skip it or replay it later from the sidebar.' },
  { tab: 'parcel', title: '1. Plot your parcel', text: 'Parcel plotting is where you start. Enter or paste the Easting and Northing of each corner, and the parcel is drawn with bearings, distances, area and a closure check.' },
  { tab: 'traverse', title: '2. Check a traverse', text: 'Traverse computation takes your field observations, shows angular and linear misclosure, and adjusts the traverse (Bowditch or Transit).' },
  { tab: 'drawing', title: '3. Add drawing details', text: 'The Drawing editor lets you add lines, polylines and labels on layers, and move the parcel corners directly.' },
  { tab: 'plan', title: '4. Set up the plan sheet', text: 'Plan layout sets the sheet size, scale, title block and surveyor details. Check the preview before you export.' },
  { tab: 'plan', title: '5. Export', text: 'Use the Export menu for a scaled vector PDF, a DXF for AutoCAD (Save As DWG there), or a KML for Google Earth. Output is a draft until a licensed surveyor checks and signs it.' },
  { tab: 'projects', title: '6. Save your work', text: 'Saved projects are kept privately in this browser. Cloud sync copies a project to your account so you can open it on another device.' },
  { tab: 'cloud', title: '7. Your account and the app', text: 'Cloud sync is also where you save your surveyor details. You can install SurveyDraft NG as an app from the sidebar, and read the Privacy Policy and Terms at any time.' }
];

export const tourKey = userId => 'surveydraft-ng-tour-seen:' + String(userId ?? 'anonymous');

export function hasSeenTour(storage, userId) {
  try { return storage?.getItem(tourKey(userId)) === '1'; } catch { return true; }
}

export function markTourSeen(storage, userId) {
  try { storage?.setItem(tourKey(userId), '1'); } catch { /* Private mode: the tour may show again. */ }
}
