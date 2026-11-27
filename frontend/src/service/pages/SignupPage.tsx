import { createApiClient } from "../../api/client";
import { AuthForm } from "./AuthForm";

const api = createApiClient();

export function SignupPage() {
  return <AuthForm mode="signup" submit={(form) => api.POST("/member/auth/signup", { body: {
    email: String(form.get("email") ?? ""),
    password: String(form.get("password") ?? ""),
    displayName: String(form.get("displayName") ?? ""),
  } })} />;
}
