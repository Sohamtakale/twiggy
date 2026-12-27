import type { Cart } from "@/agent/types";
import { byPlace } from "@/lib/cart";
import { GroupCart, Stepper, type GroupLine } from "./GroupCart";
import type { Group } from "./GroupPanel";
import { Thali } from "./Thali";

type Props = {
  cart: Cart; group: Group; busy: boolean; onQuantity: (dishId: string, quantity: number) => void; onTakeOut: (memberId: string, dishId: string) => void;
  onCheckout: () => void; onMenu: (restaurantId?: string) => void;
};

export function CartPanel({ cart, group, busy, onQuantity, onTakeOut, onCheckout, onMenu }: Props) {
  const together = group && <GroupCart people={[{ key: "host", name: "You", tag: "Host", items: group.hostItems, share: group.hostShare }, ...group.members.map((m) => ({ key: m.id, name: m.name, joined: m.joined, items: m.items, share: m.share }))]}
    controls={(person, item) => person.key === "host"
      // The cart holds everyone's portions of a dish, so a change is made to that number.
      ? <Stepper item={item} busy={busy} max={50} onChange={(n) => onQuantity(item.dishId, (cart.items.find((i) => i.dish_id === item.dishId)?.quantity ?? item.quantity) + n - item.quantity)} />
      : <button className="link danger" disabled={busy} aria-label={`Remove ${item.name} for ${person.name}`} onClick={() => onTakeOut(person.key, item.dishId)}>Remove</button>} />;

  if (cart.items.length === 0) {
    return together
      ? <div className="group-cart"><h2>Group cart</h2>{together}<p className="muted">Everyone can add dishes from any restaurant.</p><button className="button quiet" disabled={busy} onClick={() => onMenu()}>Browse menus</button></div>
      : <div className="cart-empty"><h2>Your cart</h2><Thali items={[]} /><p>An empty plate. Tell Genie what you feel like, or pick from a menu.</p><button className="button quiet" disabled={busy} onClick={() => onMenu()}>Browse menus</button></div>;
  }
  const lines: GroupLine[] = cart.items.map((i) => ({ dishId: i.dish_id, name: i.name, quantity: i.quantity, unitPrice: i.unit_price }));
  return (
    <>
      <h2>{group ? "Group cart" : "Your cart"}</h2>
      {byPlace(cart).map((r) => <button className="link cart-place" key={r.id} onClick={() => onMenu(r.id)}>{r.name}, {cart.restaurant ? "see menu" : `₹${r.total}, ${r.eta_minutes} min`}</button>)}
      {group && <button className="button quiet small" onClick={() => onMenu()}>All menus</button>}
      {together ?? <>
        <Thali items={cart.items.map((i) => ({ id: i.dish_id, name: i.name }))} />
        <ul className="cart-items">{lines.map((i) => (
          <li key={i.dishId}>
            <span>{i.name}<small>₹{i.unitPrice} each</small></span>
            <Stepper item={i} busy={busy} max={50} onChange={(n) => onQuantity(i.dishId, n)} />
            <b>₹{i.unitPrice * i.quantity}</b>
          </li>))}
        </ul></>}
      {cart.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
      <div className="cart-total"><span>Total<small>{cart.eta_minutes} min, no extra fees{!cart.restaurant && `. One order for each of the ${cart.restaurants.length} restaurants`}</small></span><b>₹{cart.total}</b></div>
      <button className="button wide" disabled={busy} onClick={onCheckout}>Review order</button>
    </>
  );
}
