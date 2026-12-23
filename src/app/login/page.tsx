import { AuthForm } from "@/components/AuthForm";

export default async function Login({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  return <main className="narrow"><AuthForm startNew={(await searchParams).new === "1"} /></main>;
}
