import type { Cart } from "@/agent/types";

export function CartPanel({ cart, busy, onQuantity, onCheckout }: { cart: Cart; busy: boolean; onQuantity: (dishId: string, quantity: number) => void; onCheckout: () => void }) {
  if (cart.items.length === 0) {
    return <div className="cart-empty"><h2>Your cart</h2><p>Nothing here yet. Tell Genie what you feel like, and it will fill this in.</p></div>;
  }
  return (
    <>
      <h2>Your cart</h2>
      <p className="muted">{cart.restaurant?.name}</p>
      <ul className="cart-items">{cart.items.map((i) => (
        <li key={i.dish_id}>
          <span>{i.name}<small>₹{i.unit_price} each</small></span>
          <span className="stepper">
            <button disabled={busy} aria-label={`One less ${i.name}`} onClick={() => onQuantity(i.dish_id, i.quantity - 1)}>−</button>
            <output aria-label="Quantity">{i.quantity}</output>
            <button disabled={busy || i.quantity >= 50} aria-label={`One more ${i.name}`} onClick={() => onQuantity(i.dish_id, i.quantity + 1)}>+</button>
          </span>
          <b>₹{i.line_total}</b>
        </li>))}
      </ul>
      {cart.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
      <div className="cart-total"><span>Total<small>{cart.eta_minutes} min, no extra fees</small></span><b>₹{cart.total}</b></div>
      <button className="button wide" disabled={busy} onClick={onCheckout}>Review order</button>
    </>
  );
}
