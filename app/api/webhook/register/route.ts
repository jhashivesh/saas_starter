import { Webhook } from "svix";
import { headers } from "next/headers";
import { WebhookEvent } from "@clerk/nextjs/server";
import prisma from "@/lib/prisma";

export async function POST(req: Request) {
  const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;

  if (!WEBHOOK_SECRET) {
    throw new Error(
      "Please add WEBHOOK_SECRET from Clerk Dashboard to .env or .env.local"
    );
  }

  const headerPayload = await headers();
  const svix_id = headerPayload.get("svix-id");
  const svix_timestamp = headerPayload.get("svix-timestamp");
  const svix_signature = headerPayload.get("svix-signature");

  if (!svix_id || !svix_timestamp || !svix_signature) {
    return new Response("Error occurred -- no svix headers", {
      status: 400,
    });
  }

  const payload = await req.json();
  const body = JSON.stringify(payload);

  const wh = new Webhook(WEBHOOK_SECRET);
  let evt: WebhookEvent;

  try {
    evt = wh.verify(body, {
      "svix-id": svix_id,
      "svix-timestamp": svix_timestamp,
      "svix-signature": svix_signature,
    }) as WebhookEvent;
  } catch (err) {
    console.error("Error verifying webhook:", err);
    return new Response("Error occurred", {
      status: 400,
    });
  }

  const { id } = evt.data;
  const eventType = evt.type;

  console.log(`Webhook with an ID of ${id} and type of ${eventType}`);
  console.log("Webhook body:", body);

  // Handling 'user.created' event
  if (eventType === "user.created") {
    try {
      console.log("Full event data:", JSON.stringify(evt.data, null, 2));
      
      // Try multiple ways to get the email address
      let emailAddress = null;
      
      // Method 1: Try to get from email_addresses array with primary_email_address_id
      if (evt.data.email_addresses && Array.isArray(evt.data.email_addresses) && evt.data.email_addresses.length > 0) {
        console.log("Email addresses found:", evt.data.email_addresses);
        
        if (evt.data.primary_email_address_id) {
          const primaryEmail = evt.data.email_addresses.find(
            (email) => email.id === evt.data.primary_email_address_id
          );
          if (primaryEmail && primaryEmail.email_address) {
            emailAddress = primaryEmail.email_address;
            console.log("Found primary email:", emailAddress);
          }
        }
        
        // Method 2: If no primary email, try the first email address
        if (!emailAddress && evt.data.email_addresses.length > 0) {
          const firstEmail = evt.data.email_addresses[0];
          if (firstEmail && firstEmail.email_address) {
            emailAddress = firstEmail.email_address;
            console.log("Using first email as fallback:", emailAddress);
          }
        }
      }
      
      // Method 3: Try to get email from any other possible fields (with type assertion)
      if (!emailAddress) {
        const data = evt.data as any;
        if (data.email_address && typeof data.email_address === 'string') {
          emailAddress = data.email_address;
          console.log("Found email in email_address field:", emailAddress);
        } else if (data.email && typeof data.email === 'string') {
          emailAddress = data.email;
          console.log("Found email in email field:", emailAddress);
        } else if (data.email_address && typeof data.email_address === 'object') {
          emailAddress = data.email_address.email_address || data.email_address.email;
          console.log("Found email in email_address object:", emailAddress);
        }
      }

      // Create the user in the database
      // If no email is found, create with temporary email that can be updated later
      const userData: any = {
        id: evt.data.id!,
        isSubscribed: false, // Default setting
      };
      
      if (emailAddress) {
        userData.email = emailAddress;
        console.log("Creating user with email:", emailAddress);
      } else {
        // Create a temporary email - this will be updated when email.created event is received
        const tempEmail = `temp-${evt.data.id}@temp.com`;
        userData.email = tempEmail;
        console.log("No email found in user.created event, creating user with temporary email:", tempEmail);
        console.log("User will be updated when email.created event is received");
      }

      const newUser = await prisma.user.create({
        data: userData,
      });
      console.log("New user created:", newUser);
    } catch (error) {
      console.error("Error creating user in database:", error);
      return new Response("Error creating user", { status: 500 });
    }
  }

  // Handling 'email.created' event
  if (eventType === "email.created") {
    try {
      console.log("Email address created event:", JSON.stringify(evt.data, null, 2));
      
      const emailData = evt.data as any;
      const userId = emailData.user_id;
      const emailAddress = emailData.email_address;
      
      if (!userId || !emailAddress) {
        console.error("Missing user_id or email_address in email.created event");
        return new Response("Missing required data", { status: 400 });
      }

      // Update the user with the email address
      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: { email: emailAddress },
      });
      console.log("User email updated:", updatedUser);
    } catch (error) {
      console.error("Error updating user email:", error);
      return new Response("Error updating user email", { status: 500 });
    }
  }

  return new Response("Webhook received successfully", { status: 200 });
}