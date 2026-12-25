import type { Cart } from "@/agent/types";
import { Thali } from "./Thali";

type Props = { cart: Cart; busy: boolean; onQuantity: (dishId: string, quantity: number) => void; onCheckout: () => void; onMenu: (restaurantId?: string) => void };

export function CartPanel({ cart, busy, onQuantity, onCheckout, onMenu }: Props) {
  if (cart.items.length === 0) {
    return <div className="cart-empty"><h2>Your cart</h2><Thali items={[]} /><p>An empty plate. Tell Genie what you feel like, or pick from a menu.</p><button className="button quiet" onClick={() => onMenu()}>Browse menus</button></div>;
  }
  return (
    <>
      <h2>Your cart</h2>
      <button className="link cart-place" onClick={() => onMenu(cart.restaurant?.id)}>{cart.restaurant?.name}, see menu</button>
      <Thali items={cart.items.map((i) => ({ id: i.dish_id, name: i.name }))} />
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
