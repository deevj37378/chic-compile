import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy · Chic Compile" };

export default function Privacy() {
  return (
    <main className="doc">
      <p className="card-index">
        <Link href="/">← Chic Compile</Link>
      </p>
      <h1>Privacy, in plain English</h1>
      <p>Last updated 23 December 2026.</p>

      <h2>What stays on your device</h2>
      <p>
        Your closet, your photos, every try-on image, your saved looks, your week plan and what the stylist remembers about you are stored in this browser
        (IndexedDB). There is no account and no copy on our server. If you clear this site’s data, or use a private window, they are gone. You can export
        everything as a file, import it again, or delete everything from the Settings panel.
      </p>

      <h2>What leaves your device, and why</h2>
      <ul>
        <li>
          <strong>Photos of your clothes</strong> go to <strong>Google’s Gemini API</strong> to find each garment and suggest its name, type and colour. Backgrounds
          are removed on your device. You can choose to tag clothes yourself instead, and then nothing is sent
          for tagging. Clothes you pick for a try-on also go to Gemini for a safety check and to <strong>Clothsy AI</strong>.
        </li>
        <li>
          <strong>Your own photo</strong> is first turned upright, resized to at most 1600 pixels and re-encoded, which removes location and all other hidden
          data. It then goes to <strong>Google Gemini</strong> (to check it shows one adult, full length, clearly) and to <strong>Clothsy AI</strong> (to make
          the try-on images). Clothsy says it keeps the photo, the clothes photo and the result for 90 days, uses them to check quality and to train and improve its AI, and then deletes them. Deleting an image does not remove what a model has already learned from it. To have yours deleted sooner, email support@fabricvton.com. See <a href="https://clothsyai.fabricvton.com/photos-and-ai" target="_blank" rel="noopener noreferrer">Clothsy’s photo policy</a>.
        </li>
        <li>
          <strong>The stylist</strong> (text or voice) sends your messages, a small picture of what is on screen, a description of the scene and the list of your
          clothes it asks for to <strong>Google Gemini</strong>. Voice audio streams to Google while the microphone is on; it stops the moment you end the conversation.
        </li>
        <li>
          <strong>Hugging Face</strong> is used only if you choose the backup try-on engine (FASHN) or ask for a turning view. These run on public Hugging Face
          Spaces.
        </li>
        <li>
          <strong>Weather</strong> comes from Open-Meteo. Only the city name you type (or rounded coordinates, if you allow location) is sent.
        </li>
      </ul>
      <p>
        <strong>Google’s free tier:</strong> Google may use content sent through the free Gemini API to improve its products. Don’t add anything you are not
        comfortable with that.
      </p>

      <h2>What our server does</h2>
      <p>
        Our server passes your photos to the services above and returns the results. It does not keep them and never writes them to a log. It keeps a random
        visitor id in a cookie and anonymous daily counters, so the free allowances are shared fairly. Counters expire after a day.
      </p>

      <h2>Rules we follow</h2>
      <ul>
        <li>Only adults, and only photos of yourself. Photos that appear to show a child are refused.</li>
        <li>Every generated image is labelled as AI-generated. It is a visualisation, not proof of how something fits.</li>
        <li>The stylist talks about clothes, never about your body, and does not assume your gender.</li>
      </ul>
    </main>
  );
}
