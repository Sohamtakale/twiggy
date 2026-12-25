import { AuthForm } from "@/components/AuthForm";
import { Photo } from "@/components/Photo";

export default async function Login({ searchParams }: { searchParams: Promise<{ new?: string; ended?: string }> }) {
  const { new: isNew, ended } = await searchParams;
  return (
    <div className="auth">
      <main className="narrow">{ended && <p className="warn" role="status">You were signed out. Sign in and your cart will be waiting.</p>}<AuthForm startNew={isNew === "1"} /></main>
      <div className="auth-art" aria-hidden="true"><div className="plate"><div className="plate-food"><Photo name="Veg Thali (Coastal)" /></div></div></div>
    </div>
  );
}
