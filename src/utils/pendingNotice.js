/**
 * A toast to show after the page reloads, for an action that ends in a reload.
 * Kept for the tab only, and shown once.
 */
const KEY = 'cbm-pending-notice';

export const leaveNotice = (notice) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(notice));
  } catch {
    /* the action still happened; only its confirmation is lost */
  }
};

export const takeNotice = () => {
  try {
    const notice = JSON.parse(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    return notice;
  } catch {
    return null;
  }
};
