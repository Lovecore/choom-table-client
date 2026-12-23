// Just enough to draw without a framework. `h` makes elements, `morph` turns what is on the page into what was just made.
//
// Text always goes in as text, never as HTML: names, chat and log lines come from other people.

const EVENTS = ['onclick', 'onsubmit', 'oninput', 'onchange'];

/** h('button', { class: 'main', onclick: go, disabled: false }, 'Go') */
export function h(tag, attributes, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (EVENTS.includes(name)) element[name] = value;
    else if (value === true) element.setAttribute(name, '');
    else if (value !== false && value != null) element.setAttribute(name, value);
  }
  element.append(...children.flat(Infinity).filter((child) => child != null && child !== false && child !== ''));
  return element;
}

/**
 * Makes `now` equal to `next` and keeps every element that can stay. Replacing the whole board for each view would lose
 * the scroll place and the focus, and would swallow a click whose button is replaced between press and release: views
 * come in bursts.
 *
 * Give elements that move among their siblings a `data-key`.
 */
export function morph(now, next) {
  if (now.nodeType !== next.nodeType || now.nodeName !== next.nodeName || keyOf(now) !== keyOf(next)) {
    now.replaceWith(next);
    return;
  }
  if (now.nodeType === Node.TEXT_NODE) {
    if (now.data !== next.data) now.data = next.data;
    return;
  }
  // `open` on a <details> is the reader's, not ours.
  for (const { name } of [...now.attributes]) if (!next.hasAttribute(name) && name !== 'open') now.removeAttribute(name);
  for (const { name, value } of next.attributes) if (now.getAttribute(name) !== value) now.setAttribute(name, value);
  for (const name of EVENTS) now[name] = next[name];

  const keyed = new Map([...now.childNodes].filter(keyOf).map((child) => [keyOf(child), child]));
  let place = now.firstChild;
  for (const wanted of [...next.childNodes]) {
    const same = keyOf(wanted) ? keyed.get(keyOf(wanted)) : place && !keyOf(place) ? place : null;
    if (!same) {
      now.insertBefore(wanted, place);
      continue;
    }
    if (same === place) place = place.nextSibling;
    else now.insertBefore(same, place);
    morph(same, wanted);
  }
  while (place) {
    const extra = place;
    place = place.nextSibling;
    extra.remove();
  }
}

const keyOf = (node) => node.dataset?.key ?? null;
