import Editor from "./Editor";

export default function Onboarding() {
  return <section className="card onboarding">
    <p className="eyebrow">Your Frap-E account</p>
    <h1>Set up your profile</h1>
    <p className="intro">People can find you by username. Your phone number stays private.</p>
    <Editor/>
  </section>;
}
