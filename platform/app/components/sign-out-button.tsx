import { Form } from "react-router";

export function SignOutButton() {
  return (
    <Form method="post" action="/sign-out" className="sign-out-form">
      <button type="submit" className="button button-secondary sign-out-button">
        Sign out
      </button>
    </Form>
  );
}
