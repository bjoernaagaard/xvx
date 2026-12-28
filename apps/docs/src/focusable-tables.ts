import { defineHastPlugin } from "satteri";

/** Adds tabindex="0" to Markdown tables so horizontal scroll containers are keyboard-focusable. */
export const focusableTables = defineHastPlugin({
  element: {
    filter: ["table"],
    visit(node, ctx) {
      if (
        node.properties["tabindex"] === undefined &&
        node.properties.tabIndex === undefined
      ) {
        ctx.setProperty(node, "tabIndex", 0);
      }
    },
  },
  name: "xvx-focusable-tables",
});
