"use client";
import { useState } from "react";

export default function ShareButton() {
  const [copied, setCopied] = useState(false);

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", window.location.href);
    }
  }

  return (
    <button
      onClick={share}
      className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-teal-800 shadow transition hover:scale-105"
    >
      {copied ? "Link copied" : "Share trip"}
    </button>
  );
}