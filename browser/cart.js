(_, { url, action, product }) => {
  if (
    location.href !== url ||
    document.querySelector(
      "dialog[open],[role=dialog][aria-modal=true],input[type=password]",
    )
  )
    return "blocked";
  const norm = (s) =>
    s
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const visible = (e) =>
    e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    e.getClientRects().length;
  const root = document.querySelector("main,[role=main]");
  if (!root) return "unavailable";
  const labels = {
    add: [
      "adauga in cos",
      "adauga in cosul de cumparaturi",
      "add to cart",
      "adauga in cosul meu",
    ],
    increase: ["+", "mareste cantitatea", "increase quantity"],
    decrease: ["-", "−", "micsoreaza cantitatea", "decrease quantity"],
    remove: ["sterge din cos", "elimina din cos", "remove from cart"],
  };
  const scope =
    action === "add"
      ? '[itemtype$="/Product"],[data-testid="product-detail"],.product-page,.product-details,.product-main'
      : '[data-testid="cart-item"],.cart-item,.cart-product,[data-cart-item]';
  const heading = action === "add" ? "h1" : "h2,h3,a[href]";
  const matches = [...root.querySelectorAll(heading)].filter(
    (e) => visible(e) && norm(e.innerText) === norm(product),
  );
  if (matches.length !== 1) return matches.length ? "ambiguous" : "unavailable";
  const box = matches[0].closest(scope);
  if (!box || !root.contains(box)) return "unavailable";
  const buttons = [...box.querySelectorAll("button")].filter((e) => {
    const names = [e.innerText, e.getAttribute("aria-label"), e.title].filter(
      (s) => s?.trim(),
    );
    return (
      e.closest(scope) === box &&
      visible(e) &&
      !e.disabled &&
      !e.form &&
      !e.closest("a,form,[aria-disabled=true]") &&
      !e.hasAttribute("formaction") &&
      names.length &&
      names.every((s) => labels[action].includes(norm(s)))
    );
  });
  if (buttons.length !== 1) return buttons.length ? "ambiguous" : "unavailable";
  const target = buttons[0];
  target.scrollIntoView({ block: "center", behavior: "instant" });
  const rect = target.getBoundingClientRect();
  if (
    !target.contains(
      document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      ),
    )
  )
    return "blocked";
  target.click();
  return "attempted";
};
