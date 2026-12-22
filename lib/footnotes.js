// marked-footnote, with back links named by the number the reader sees.
// The plugin names them by the source label, so "[^crowdstrike]" read
// "Back to reference crowdstrike" and every note after it was one off.

import markedFootnote from "marked-footnote";

const NOTE_OR_BACKREF =
  /<li id="footnote-[^"]*">|(<a href="#footnote-ref-[^"]*" data-footnote-backref aria-label=")[^"]*(">↩(?:<sup>(\d+)<\/sup>)?<\/a>)/g;

// Second and later citations of a note follow remark-gfm's "2-2" style
export function numberBackrefs(html) {
  let note = 0;
  return html.replace(NOTE_OR_BACKREF, (match, open, close, citation) => {
    if (!open) {
      note += 1;
      return match;
    }
    const label = citation ? `${note}-${citation}` : `${note}`;
    return `${open}Back to reference ${label}${close}`;
  });
}

export function footnotes(options) {
  const extension = markedFootnote(options);
  const list = extension.extensions.find(({ name }) => name === "footnotes");
  const render = list.renderer;
  list.renderer = function (token) {
    return numberBackrefs(render.call(this, token));
  };
  return extension;
}
