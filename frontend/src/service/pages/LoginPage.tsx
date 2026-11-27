import { createApiClient } from "../../api/client";
import { AuthForm } from "./AuthForm";

const api = createApiClient();

export function LoginPage() {
  return <AuthForm mode="login"
    submit={(form) => api.POST("/member/auth/login", { body: {
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    } })}
    startTrial={() => api.POST("/member/auth/trial")} />;
}
