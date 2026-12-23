import { notFound } from "next/navigation";
import Harness from "./Harness";

// Development only: runs the figure cut-out on a picture so scripts can measure it. Not built into production.
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Harness />;
}
