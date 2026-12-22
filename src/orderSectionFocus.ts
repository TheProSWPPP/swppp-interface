export function focusOrderSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  if (!target.matches("input,textarea,button,select,a[href],[tabindex]")) target.tabIndex = -1;
  target.focus({preventScroll:true});
  // Stay put when the target is already in view, below the bar that sticks to the top.
  const {top,bottom} = target.getBoundingClientRect();
  if (top >= 114 && bottom <= window.innerHeight) return;
  // A single field goes to the middle, so its label is visible too.
  target.scrollIntoView({block: target.matches("input,textarea,select") ? "center" : "start",behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
}
