import { View } from "aspen";
import FOOTER_HTML from "@/features/footer/footer.html?raw";

// Stateless: just markup from a file. No refs, no setup, no props.
export const FooterView = View.define({ html: FOOTER_HTML, refs: {} });
