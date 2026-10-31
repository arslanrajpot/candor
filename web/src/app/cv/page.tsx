import { CvEditor } from "@/components/cv-editor";
import { ProfileForm } from "@/components/profile-form";

export const dynamic = "force-dynamic";

export default function CvPage() {
  return (
    <>
      <CvEditor />
      <ProfileForm />
    </>
  );
}
