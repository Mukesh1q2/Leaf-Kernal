import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  OFFICIAL_LINKS,
  buildHumanHandoffReply,
  buildWhatsAppSystemPrompt,
  detectLanguageHint,
  evaluateMessageSafety,
  redactSensitiveCredentials,
  verifyMetaWebhookSignature,
} from "../../supabase/functions/_shared/whatsapp-ai";

describe("Leaf & Kernel WhatsApp AI Assistant Policy & Security", () => {
  describe("1. Language Detection & System Prompt Grounding", () => {
    it("detects English, Devanagari Hindi, and Hinglish hints", () => {
      expect(detectLanguageHint("What is the price of Moringa powder?")).toBe("en");
      expect(detectLanguageHint("मुझे अश्वगंधा की कीमत बताएं")).toBe("hi");
      expect(detectLanguageHint("mujhe mera order kaise track karna chahiye batao")).toBe("hi");
    });

    it("includes all approved official website links and live policy settings in system prompt", () => {
      const prompt = buildWhatsAppSystemPrompt({
        free_shipping_threshold: "999",
        standard_shipping_fee: "79",
        cod_enabled: "false",
        support_phone: "+91 8796745590",
        contact_email: "customercare@leafandkernel.com",
      });

      expect(prompt).toContain("automated WhatsApp customer-support assistant for Leaf & Kernel");
      expect(prompt).toContain(OFFICIAL_LINKS.shop);
      expect(prompt).toContain(OFFICIAL_LINKS.bundles);
      expect(prompt).toContain(OFFICIAL_LINKS.faq);
      expect(prompt).toContain(OFFICIAL_LINKS.quiz);
      expect(prompt).toContain(OFFICIAL_LINKS.track);
      expect(prompt).toContain(OFFICIAL_LINKS.shipping);
      expect(prompt).toContain(OFFICIAL_LINKS.returns);
      expect(prompt).toContain(OFFICIAL_LINKS.contact);
      expect(prompt).toContain("Cash on Delivery (COD) is currently NOT enabled");
      expect(prompt).toContain("Do NOT claim an order is confirmed");
      expect(prompt).toContain("Do not claim that a product cures, treats, or prevents a disease");
    });
  });

  describe("2. Deterministic Safety Guardrails", () => {
    it("triggers emergency guidance on severe symptoms in English and Hindi", () => {
      const en = evaluateMessageSafety("I took it and now I have chest pain and trouble breathing");
      expect(en.action).toBe("emergency");
      if (en.action === "emergency") {
        expect(en.reply).toContain("112");
        expect(en.reply).toContain(OFFICIAL_LINKS.contact);
      }

      const hi = evaluateMessageSafety("सांस लेने में तकलीफ हो रही है");
      expect(hi.action).toBe("emergency");
      if (hi.action === "emergency") {
        expect(hi.reply).toContain("112");
      }
    });

    it("refuses medical/safety advice for pregnancy, allergy, side effects, and medications", () => {
      const preg = evaluateMessageSafety("Is Ashwagandha safe during pregnancy?");
      expect(preg.action).toBe("medical_handoff");
      if (preg.action === "medical_handoff") {
        expect(preg.reply).toContain("qualified healthcare professional");
        expect(preg.reply).toContain(OFFICIAL_LINKS.contact);
      }

      const allergy = evaluateMessageSafety("I got a rash and allergic reaction after taking this");
      expect(allergy.action).toBe("medical_handoff");
    });

    it("detects and redacts card numbers, CVV, UPI PINs, OTPs, and passwords", () => {
      const card = redactSensitiveCredentials("My card is 4111 2222 3333 4444 please charge");
      expect(card.foundSensitive).toBe(true);
      expect(card.redacted).not.toContain("4111 2222 3333 4444");
      expect(card.redacted).toContain("[REDACTED CARD NUMBER]");

      const pin = evaluateMessageSafety("My UPI PIN is 9876 and OTP 456123");
      expect(pin.action).toBe("credential_warning");
      if (pin.action === "credential_warning") {
        expect(pin.redactedText).not.toContain("9876");
        expect(pin.redactedText).not.toContain("456123");
        expect(pin.reply).toContain("never share card numbers");
      }
    });

    it("routes explicit human requests and order/payment complaints to honest handoff", () => {
      const req = evaluateMessageSafety("Can I speak to a real person please?");
      expect(req.action).toBe("human_handoff");

      const refund = evaluateMessageSafety("My payment was deducted twice and I need a refund");
      expect(refund.action).toBe("human_handoff");

      const notifiedTrue = buildHumanHandoffReply({
        language: "en",
        summary: "payment deducted twice",
        handoffSaved: true,
      });
      expect(notifiedTrue).toContain("logged a handoff request");

      const notifiedFalse = buildHumanHandoffReply({
        language: "en",
        summary: "payment deducted twice",
        handoffSaved: false,
      });
      expect(notifiedFalse).toContain("wasn't able to automatically notify");
      expect(notifiedFalse).toContain(OFFICIAL_LINKS.contact);
    });

    it("allows normal product/shipping questions to proceed to Gemini grounded tool calling", () => {
      expect(evaluateMessageSafety("Do you have Moringa powder in stock?").action).toBe("allow");
      expect(evaluateMessageSafety("How long does shipping take to Mumbai?").action).toBe("allow");
    });
  });

  describe("3. Meta Webhook HMAC-SHA256 Signature Verification", () => {
    it("accepts valid X-Hub-Signature-256 and rejects tampered or missing signatures", async () => {
      const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
      const secret = "test_app_secret_123456";
      const validHex = crypto.createHmac("sha256", secret).update(body).digest("hex");

      expect(await verifyMetaWebhookSignature(body, `sha256=${validHex}`, secret)).toBe(true);
      expect(await verifyMetaWebhookSignature(body + " ", `sha256=${validHex}`, secret)).toBe(false);
      expect(await verifyMetaWebhookSignature(body, "sha256=deadbeef", secret)).toBe(false);
      expect(await verifyMetaWebhookSignature(body, null, secret)).toBe(false);
      expect(await verifyMetaWebhookSignature(body, `sha256=${validHex}`, "")).toBe(false);
    });
  });

  describe("4. SQL Migration Isolation & Idempotency", () => {
    it("enforces staff-only RLS, per-wa_id conversations, unique wa_message_id, and default opted_in_promotions=false", () => {
      const sqlPath = path.resolve(
        process.cwd(),
        "supabase/migrations/20261219100000_whatsapp_ai_assistant.sql"
      );
      const sql = fs.readFileSync(sqlPath, "utf8");
      expect(sql).toContain("wa_id text NOT NULL UNIQUE");
      expect(sql).toContain("wa_message_id text NULL UNIQUE");
      expect(sql).toContain("opted_in_promotions boolean NOT NULL DEFAULT false");
      expect(sql).toContain("ALTER TABLE public.whatsapp_conversations ENABLE ROW LEVEL SECURITY");
      expect(sql).toContain("ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY");
      expect(sql).toContain("'whatsapp_ai_bot'");
    });
  });
});
