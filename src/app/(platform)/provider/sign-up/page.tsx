import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignUpForm } from "@/components/auth/forms";
import { signUpProvider } from "../actions";

// The description is the landing FAQ's own answer to "How can I join Sagora as a service provider?".
export const metadata: Metadata = {
  title: "Create a provider account",
  description: "Create a provider account and tell us about your business, the services you offer and where you work. Once Sagora approves your business, farmer requests appear in your workspace and you can send quotes.",
  alternates: { canonical: "/provider/sign-up" },
};

export default function Page() {
  return (
    <AuthShell
      image="/auth/provider-sign-up.jpg"
      title="Create a provider account"
      subtitle="Enter your email address to continue"
      footer={
        <>
          Already have an account? <Link href="/provider/sign-in">Sign in</Link>
        </>
      }
    >
      <SignUpForm
        action={signUpProvider}
        nameField={{ name: "businessName", label: "Business name", placeholder: "Enter your business name", autoComplete: "organization" }}
      />
    </AuthShell>
  );
}
