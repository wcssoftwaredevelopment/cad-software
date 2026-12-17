import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const normalizeOrigin = (value: string) => {
  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
};

const allowedAppOrigins = new Set(
  [
    Deno.env.get("APP_BASE_URL") ?? "",
    ...(Deno.env.get("APP_ALLOWED_ORIGINS") ?? "").split(","),
    "http://localhost:5173",
    "http://127.0.0.1:5173",
  ].map(normalizeOrigin).filter((origin): origin is string => origin !== null),
);

const corsHeadersForOrigin = (origin: string | null) => {
  const normalizedOrigin = origin ? normalizeOrigin(origin) : null;
  return {
    "Access-Control-Allow-Origin": normalizedOrigin && allowedAppOrigins.has(normalizedOrigin)
      ? normalizedOrigin
      : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
};

const jsonResponse = (status: number, body: Record<string, unknown>, origin: string | null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersForOrigin(origin), "Content-Type": "application/json" },
  });

const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);

const secretsMatch = (provided: string | null, expected: string | undefined) => {
  if (!provided || !expected) return false;
  const encoder = new TextEncoder();
  const providedBytes = encoder.encode(provided);
  const expectedBytes = encoder.encode(expected);
  if (providedBytes.length !== expectedBytes.length) return false;
  let difference = 0;
  for (let index = 0; index < providedBytes.length; index += 1) {
    difference |= providedBytes[index] ^ expectedBytes[index];
  }
  return difference === 0;
};

const sendEmail = async (
  to: string[],
  subject: string,
  html: string,
  idempotencyKey: string,
): Promise<string | null> => {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (!apiKey || !from) throw new Error("Email delivery secrets are not configured.");
  if (to.length === 0) throw new Error("No email recipients were provided.");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ from, to, subject, html }),
  });
  const responseBody = await response.text();
  if (!response.ok) {
    throw new Error(`Email provider rejected the message (${response.status}): ${responseBody.slice(0, 500)}`);
  }
  try {
    const result = JSON.parse(responseBody);
    return typeof result.id === "string" ? result.id : null;
  } catch {
    throw new Error("Email provider returned an invalid success response.");
  }
};

const buildEmail = async (
  eventType: string,
  payload: Record<string, unknown>,
  serviceClient: SupabaseClient,
) => {
  const baseUrl = Deno.env.get("APP_BASE_URL");
  if (!baseUrl) throw new Error("APP_BASE_URL is not configured.");
  const name = escapeHtml(payload.full_name || "GarmentCAD Pro user");
  const email = escapeHtml(payload.email);
  const company = escapeHtml(payload.company_name || "Not provided");
  const phone = escapeHtml(payload.phone_number || "Not provided");
  const country = escapeHtml(payload.country || "Not provided");
  const city = escapeHtml(payload.city || "Not provided");
  const emailVerificationStatus = escapeHtml(
    payload.email_verification_status || "NOT_VERIFIED",
  );
  const approvalStatus = escapeHtml(payload.approval_status || "PENDING");
  const supportEmail = Deno.env.get("SUPPORT_EMAIL");

  if (eventType === "registration") {
    const { data: admins, error } = await serviceClient
      .from("profiles")
      .select("id")
      .eq("role", "admin")
      .eq("approval_status", "APPROVED");
    if (error) {
      throw new Error(`Could not load approved Admin accounts: ${error.message}`);
    }

    const recipients = new Set<string>();
    for (const admin of admins ?? []) {
      const { data: authUserData, error: authUserError } = await serviceClient.auth.admin.getUserById(admin.id);
      if (authUserError) {
        throw new Error(`Could not load the registered email for an approved Admin account: ${authUserError.message}`);
      }

      const registeredEmail = String(authUserData.user.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(registeredEmail)) {
        throw new Error("An approved Admin account has no valid registered email address in Supabase Auth.");
      }
      recipients.add(registeredEmail);
    }
    if (recipients.size === 0) {
      throw new Error("No approved Admin accounts are configured in Supabase.");
    }

    const adminUrl = baseUrl.replace(/\/$/, "");
    const registrationDate = new Date(String(payload.registered_at ?? ""));
    const registeredAt = escapeHtml(
      Number.isNaN(registrationDate.valueOf())
        ? payload.registered_at || "Not available"
        : `${registrationDate.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC")}`,
    );
    return {
      to: [...recipients],
      subject: "New User Registration Request – GarmentCAD Pro",
      html: `<div style="font-family:Arial,sans-serif;color:#10233f;max-width:640px;margin:auto">
        <div style="background:#081a38;color:#fff;padding:22px 26px"><strong style="font-size:20px">GarmentCAD Pro</strong><div style="margin-top:5px;color:#cbd5e1">New account registration</div></div>
        <div style="padding:24px;border:1px solid #e2e8f0">
          <p>A new user has registered and is requesting access to GarmentCAD Pro. Please review the user's registration details and approve or reject the account from the Admin Dashboard.</p>
          <table style="border-collapse:collapse;width:100%">
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Full name</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${name}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Email</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${email}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Company</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${company}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Phone</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${phone}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Country</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${country}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>City</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${city}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Registered</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${registeredAt}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0"><strong>Email verification</strong></td><td style="padding:8px;border-bottom:1px solid #e2e8f0">${emailVerificationStatus}</td></tr>
            <tr><td style="padding:8px"><strong>Account approval</strong></td><td style="padding:8px">${approvalStatus}</td></tr>
          </table>
          <p style="margin-top:24px"><a href="${escapeHtml(adminUrl)}" style="background:#0b4da2;color:#fff;text-decoration:none;padding:11px 16px;border-radius:6px;display:inline-block">Review in Admin Dashboard — User Management</a></p>
        </div>
      </div>`,
    };
  }

  const approved = eventType === "approved";
  return {
    to: [String(payload.email ?? "")],
    subject: approved
      ? "Your GarmentCAD Pro Account Has Been Approved"
      : "GarmentCAD Pro Account Registration Update",
    html: `<div style="font-family:Arial,sans-serif;color:#10233f;max-width:640px;margin:auto">
      <div style="background:#081a38;color:#fff;padding:22px 26px"><strong style="font-size:20px">GarmentCAD Pro</strong></div>
      <div style="padding:24px;border:1px solid #e2e8f0">
        <p>Hello ${name},</p>
        ${
          approved
            ? "<p>Your GarmentCAD Pro account has been approved. You can sign in once you have also confirmed your email address.</p>"
            : `<p>We’re sorry to inform you that your GarmentCAD Pro account registration has been rejected. Please contact the administrator for further assistance.${
              supportEmail
                ? ` Support: <a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a>.`
                : ""
            }</p>`
        }
        <p style="color:#64748b;font-size:13px">This is an automated account-status notification.</p>
      </div>
    </div>`,
  };
};

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  const respond = (status: number, body: Record<string, unknown>) =>
    jsonResponse(status, body, origin);

  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeadersForOrigin(origin) });
  }
  if (request.method !== "POST") return respond(405, { error: "Method not allowed." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return respond(500, { error: "Supabase function secrets are not configured." });
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let notificationId: string | null = null;
  let action = "";

  try {
    const body = await request.json();
    action = String(body.action ?? "");

    if (action === "registration_notice") {
      if (!Deno.env.get("ACCOUNT_NOTIFICATION_WEBHOOK_SECRET")) {
        return respond(500, { error: "Registration notification authentication is not configured." });
      }
      if (!secretsMatch(
        request.headers.get("x-garmentcad-notification-secret"),
        Deno.env.get("ACCOUNT_NOTIFICATION_WEBHOOK_SECRET"),
      )) {
        return respond(401, { error: "Invalid registration notification credentials." });
      }
      if (typeof body.userId !== "string") {
        return respond(400, { error: "A registered user ID is required." });
      }
      const { data, error } = await serviceClient.rpc("claim_account_email_notification", {
        p_notification_id: null,
        p_user_id: body.userId,
        p_event_type: "registration",
      });
      if (error) throw error;
      if (!data) return respond(200, { delivered: false });
      notificationId = data.id;
      await deliverNotification(serviceClient, data);
      return respond(200, { delivered: true });
    }

    const authorization = request.headers.get("Authorization");
    const token = authorization?.replace(/^Bearer\s+/i, "");
    if (!token) return respond(401, { error: "Administrator authentication is required." });

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) {
      return respond(401, { error: "Administrator authentication is invalid." });
    }
    const { data: adminProfile, error: profileError } = await serviceClient
      .from("profiles")
      .select("role, approval_status")
      .eq("id", authData.user.id)
      .single();
    if (profileError) throw profileError;
    if (adminProfile.role !== "admin" || adminProfile.approval_status !== "APPROVED") {
      return respond(403, { error: "Administrator access is required." });
    }

    if (action === "approve_account" || action === "reject_account") {
      if (typeof body.userId !== "string") {
        return respond(400, { error: "A user ID is required." });
      }
      const { data, error } = await authClient.rpc("admin_set_account_approval", {
        p_user_id: body.userId,
        p_status: action === "approve_account" ? "APPROVED" : "REJECTED",
      });
      if (error) throw error;
      if (!data) return respond(200, { updated: false, emailDelivered: true });
      notificationId = data;
    } else if (action === "retry_registration_notice") {
      if (typeof body.userId !== "string") {
        return respond(400, { error: "A user ID is required." });
      }
      const { data, error } = await serviceClient.rpc("claim_account_email_notification", {
        p_notification_id: null,
        p_user_id: body.userId,
        p_event_type: "registration",
      });
      if (error) throw error;
      if (!data) return respond(200, { delivered: false });
      notificationId = data.id;
      await deliverNotification(serviceClient, data);
      return respond(200, { delivered: true });
    } else if (action === "retry_user_notification") {
      if (
        typeof body.userId !== "string"
        || !["approved", "rejected"].includes(String(body.eventType))
      ) {
        return respond(400, { error: "A user and notification type are required." });
      }
      const { data: target, error: targetError } = await serviceClient
        .from("profiles")
        .select("approval_status")
        .eq("id", body.userId)
        .single();
      if (targetError) throw targetError;
      const currentStatus = body.eventType === "approved" ? "APPROVED" : "REJECTED";
      if (target.approval_status !== currentStatus) {
        return respond(409, { error: "That notification no longer matches the account status." });
      }
      const { data, error } = await serviceClient.rpc("claim_account_email_notification", {
        p_notification_id: null,
        p_user_id: body.userId,
        p_event_type: body.eventType,
      });
      if (error) throw error;
      if (!data) return respond(200, { delivered: false });
      notificationId = data.id;
      try {
        await deliverNotification(serviceClient, data);
        return respond(200, { delivered: true });
      } catch (error) {
        return respond(200, {
          delivered: false,
          error: error instanceof Error ? error.message : "Email delivery failed.",
        });
      }
    } else {
      return respond(400, { error: "Unknown notification action." });
    }

    const { data: notification, error: claimError } = await serviceClient.rpc(
      "claim_account_email_notification",
      {
        p_notification_id: notificationId,
        p_user_id: null,
        p_event_type: null,
      },
    );
    if (claimError) throw claimError;
    if (!notification) return respond(200, { updated: true, emailDelivered: false });
    try {
      await deliverNotification(serviceClient, notification);
    } catch (error) {
      if (action === "approve_account" || action === "reject_account") {
        return respond(200, {
          updated: true,
          emailDelivered: false,
          emailError: error instanceof Error ? error.message : "Email delivery failed.",
        });
      }
      throw error;
    }
    return respond(200, { updated: true, emailDelivered: true });
  } catch (error) {
    console.error("Account notification failed:", error);
    return respond(500, {
      error: error instanceof Error ? error.message : "Account notification failed.",
      updated: Boolean(notificationId),
    });
  }
});

async function deliverNotification(
  serviceClient: SupabaseClient,
  notification: Record<string, unknown>,
) {
  const id = String(notification.id);
  try {
    const payload = (notification.payload ?? {}) as Record<string, unknown>;
    const message = await buildEmail(String(notification.event_type), payload, serviceClient);
    const providerMessageId = await sendEmail(
      message.to,
      message.subject,
      message.html,
      `garmentcad-account-${id}`,
    );
    const { error } = await serviceClient.rpc("finish_account_email_notification", {
      p_notification_id: id,
      p_delivered: true,
      p_error: null,
    });
    if (error) throw error;
    console.info("Resend accepted account notification.", {
      notificationId: id,
      providerMessageId,
      recipientCount: message.to.length,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Email delivery failed.";
    const { error: finishError } = await serviceClient.rpc("finish_account_email_notification", {
      p_notification_id: id,
      p_delivered: false,
      p_error: reason,
    });
    if (finishError) console.error("Could not release failed email notification:", finishError);
    throw error;
  }
}
