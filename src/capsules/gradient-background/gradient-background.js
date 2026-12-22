// Places the gradient nodes at random, drifts them, and holds them still where
// the machine can't keep up. Kept in sessionStorage so a new page keeps the look.

(() => {
  const nodes = [
    ...document.querySelectorAll(
      '[data-capsule="gradient-background"][data-animated="true"] .gradient-node'
    ),
  ];
  if (!nodes.length) return;

  const STORAGE_KEY = "gradient_cfg";
  const STEPS_PER_SECOND = 10;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const top = -0.1 * vh;
  const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
  const spread = () => (Math.random() - 0.5) * 0.32 * Math.min(vw, vh);

  let config;
  try {
    config = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    // blocked or unreadable storage, start afresh
  }
  const save = () => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore
    }
  };

  if (config?.vw !== vw || config.vh !== vh) {
    config = {
      vw,
      vh,
      nodes: [0.4, 0.5, 0.45, 0.6].map((size) => {
        const maxX = vw - vh * size;
        const maxY = vh * (1.2 - size);
        const startX = Math.random() * maxX;
        const startY = Math.random() * maxY + top;
        return {
          startX,
          startY,
          duration: 18 + Math.random() * 14,
          wp: [0, 1, 2, 3].map((k) => ({
            // The drift starts from the resting spot
            x: k ? clamp(startX + spread(), 0, maxX) : startX,
            y: k ? clamp(startY + spread(), top, top + maxY) : startY,
            scale: 1.3 + Math.random() * 0.5,
          })),
        };
      }),
    };
    save();
  }

  // Redrawing the whole screen for a drift this slow and soft only shows about
  // ten times a second, so each leg eases in steps that all nodes take together
  function drift({ style }, { duration, wp }) {
    wp.forEach(({ x, y, scale }, k) => {
      style.setProperty(`--float-x${k}`, `${x}px`);
      style.setProperty(`--float-y${k}`, `${y}px`);
      style.setProperty(`--float-s${k}`, scale);
    });
    const steps = Math.round((duration / 4) * STEPS_PER_SECOND);
    const stops = Array.from({ length: steps }, (_, i) => {
      const eased = (1 - Math.cos((Math.PI * i) / steps)) / 2;
      return `${eased} ${(100 * i) / steps}% ${(100 * (i + 1)) / steps}%`;
    });
    style.animation = `ambient-float ${(4 * steps) / STEPS_PER_SECOND}s ease-in-out infinite`;
    // Browsers without linear() ignore this and drift smoothly
    style.animationTimingFunction = `linear(${stops})`;
  }

  // Flat transforms let the nodes and grain share one layer, which is what
  // makes scrolling cheap without a GPU
  function rest() {
    nodes.forEach((node, i) => {
      node.style.transform = config.rest[i];
      node.style.animation = "none";
    });
  }

  // Firefox draws on another thread, so its frames are never late. It refuses
  // this context without a GPU; other browsers are slower to ask, and lie.
  function lacksGpuInFirefox() {
    return (
      CSS.supports("-moz-appearance", "none") &&
      !document
        .createElement("canvas")
        .getContext("webgl", { failIfMajorPerformanceCaveat: true })
    );
  }

  // Without a GPU every step repaints the screen, and the frame after it comes
  // late. If that happens to half the steps in both of the first two seconds
  // after load, settle for good where the nodes are; a page that is only busy
  // starting up has caught up by the second.
  function settleIfSlow() {
    const late = [0, 0];
    let first;
    let last;
    requestAnimationFrame(function count(now) {
      first ??= now;
      const second = Math.min(1, Math.floor((now - first) / 1000));
      if (now - last > 25) late[second] += 1;
      last = now;
      if (now - first < 2000) return requestAnimationFrame(count);
      const slow = Math.min(...late) >= STEPS_PER_SECOND / 2;
      if (!slow && !lacksGpuInFirefox()) return;
      config.rest = nodes.map((node) => getComputedStyle(node).transform);
      rest();
      save();
    });
  }

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (config.rest && !still) return rest();
  nodes.forEach((node, i) => {
    const { startX, startY } = config.nodes[i];
    node.style.transform = `translate(${startX}px, ${startY}px)`;
    if (!still) drift(node, config.nodes[i]);
  });
  if (still) return;
  if (document.readyState === "complete") settleIfSlow();
  else window.addEventListener("load", settleIfSlow, { once: true });
})();
