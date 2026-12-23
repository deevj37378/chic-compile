/** Ask the stylist something from anywhere in the app (opens the stylist and sends it). */
export function askStylist(text: string) {
  window.dispatchEvent(new CustomEvent("stylist:ask", { detail: text }));
}
