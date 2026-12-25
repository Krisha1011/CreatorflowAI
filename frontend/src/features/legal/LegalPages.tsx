import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AmbientBackground, LogoMark } from '@/components/ui'

const EMAIL = 'pkrisha644@gmail.com'
const UPDATED = '25 December 2026'

const PAGES = [
  ['/privacy', 'Privacy policy'],
  ['/terms', 'Terms of use'],
  ['/data-deletion', 'Data deletion'],
] as const

/** Small links to the three pages, for the sign-in screens and Settings. */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={className}>
      <ul className="m-0 flex list-none flex-wrap justify-center gap-x-4 gap-y-1 p-0 text-[12.5px]">
        {PAGES.map(([to, label]) => (
          <li key={to}>
            <Link to={to} className="text-muted underline-offset-2 hover:text-ink hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Mail() {
  return (
    <a href={`mailto:${EMAIL}`} className="font-semibold break-words text-primary-ink">
      {EMAIL}
    </a>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7 [&_li]:my-1.5 [&_p]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
      <h2 className="m-0 text-[18px] font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** Public pages: they open without signing in, as Meta's reviewers need. */
function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    const before = document.title
    document.title = `${title} · CreatorFlow AI`
    window.scrollTo?.(0, 0)
    return () => {
      document.title = before
    }
  }, [title])
  return (
    <div className="relative min-h-screen px-4 py-8 sm:py-12">
      <AmbientBackground />
      <div className="relative mx-auto max-w-[760px]">
        <Link to="/" className="mb-6 inline-flex items-center gap-2.5 text-ink">
          <LogoMark />
          <span className="font-display text-[17px] font-semibold">CreatorFlow AI</span>
        </Link>
        <main className="rounded-xl border border-line bg-paper p-6 text-[14.5px] leading-relaxed text-ink-soft sm:p-9">
          <h1 className="m-0 text-[28px] leading-tight font-semibold text-ink">{title}</h1>
          <p className="mt-1.5 mb-0 text-[13px] text-muted">Last updated {UPDATED}</p>
          {children}
        </main>
        <LegalLinks className="mt-6" />
      </div>
    </div>
  )
}

export function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p className="mt-5">
        CreatorFlow AI is a student project made and run by Krisha. It isn&apos;t a company. It
        helps you write posts and make reels for your Instagram account. This page says what the app
        keeps about you, why, and how to have it deleted.
      </p>
      <Section title="What the app keeps">
        <ul>
          <li>
            <b>Your account:</b> name, email and password. The password is stored only as a one-way
            hash, so nobody can read it.
          </li>
          <li>
            <b>Your brand:</b> the profile, products and documents you add, and the photos, videos,
            music and voice recordings you upload.
          </li>
          <li>
            <b>What you make:</b> posts, images, reels, campaigns and their schedule.
          </li>
          <li>
            <b>Use of the app:</b> a record of actions such as approving or deleting a post, and of
            AI requests and their cost.
          </li>
          <li>
            <b>Notifications:</b> if you turn on phone notifications, the address your browser gives
            for sending them, and which browser it is.
          </li>
        </ul>
      </Section>
      <Section title="What comes from Instagram">
        <p>
          Only if you connect your Instagram professional account, the app uses Meta&apos;s API to:
        </p>
        <ul>
          <li>
            keep your account id, username, name, profile picture, number of posts and an access
            token (stored encrypted);
          </li>
          <li>read your profile and recent posts during setup, to suggest your brand profile;</li>
          <li>publish the posts and reels you approved;</li>
          <li>
            look up public business accounts you may compete with: their profile, recent posts and
            like and comment counts.
          </li>
        </ul>
        <p>
          The app never sees your Instagram or Facebook password and doesn&apos;t read your
          messages. Instagram data is not sold, and not used for advertising.
        </p>
      </Section>
      <Section title="Who else handles your data">
        <ul>
          <li>
            <b>Google (Gemini API):</b> your brief, brand details, relevant parts of your documents,
            photos, audio and still pictures from your videos, Instagram post text and public
            competitor posts are sent to Google to write text and make images and voices.
            Google&apos;s Gemini API terms apply, so don&apos;t upload anything confidential.
          </li>
          <li>
            <b>Meta (Instagram):</b> receives the posts you publish.
          </li>
          <li>
            <b>Pexels:</b> may receive a few search words when an AI reel needs stock video. Nothing
            about you is sent.
          </li>
          <li>
            <b>Delivery services:</b> ngrok carries the connection to the app, and your
            browser&apos;s push service delivers phone notifications.
          </li>
        </ul>
        <p>Your data isn&apos;t sold, and there are no ads or tracking tools in the app.</p>
        <p>
          People you invite to your workspace can see the brand and its posts, as their role allows.
        </p>
      </Section>
      <Section title="How long it is kept">
        <ul>
          <li>Your account and content: until you delete them.</li>
          <li>
            Original videos and photos uploaded for a reel: cleared about 7 days after the reel is
            posted.
          </li>
          <li>Competitors&apos; posts: deleted after about 30 days.</li>
          <li>The Instagram token: until you disconnect Instagram or delete your account.</li>
        </ul>
      </Section>
      <Section title="On your device">
        <p>
          The app stores your sign-in and a few display choices in your browser. It uses no
          advertising or tracking cookies.
        </p>
      </Section>
      <Section title="Your choices">
        <p>
          You can edit your details, disconnect Instagram or delete your account in Settings. See{' '}
          <Link to="/data-deletion" className="font-semibold text-primary-ink">
            Data deletion
          </Link>
          . To ask what is kept about you, or to have it corrected, write to <Mail />.
        </p>
      </Section>
      <Section title="Security">
        <p>
          Passwords are hashed, Instagram tokens are encrypted, and each workspace can only see its
          own data. No system is perfectly safe, and this is a student project, so please use a
          password you don&apos;t use anywhere else.
        </p>
      </Section>
      <Section title="Changes and contact">
        <p>
          If this page changes, the date at the top changes too. Questions: <Mail />.
        </p>
      </Section>
    </LegalPage>
  )
}

export function TermsPage() {
  return (
    <LegalPage title="Terms of use">
      <p className="mt-5">
        CreatorFlow AI is a free student project made and run by Krisha, not a business. By using it
        you agree to these terms.
      </p>
      <Section title="Your account">
        <p>
          Give a real email, keep your password private, and only connect an Instagram account you
          own or are allowed to manage. You are responsible for what happens in your account.
        </p>
      </Section>
      <Section title="Your content">
        <p>
          What you upload and make stays yours. You let the app store it, process it and send it to
          the services in the{' '}
          <Link to="/privacy" className="font-semibold text-primary-ink">
            privacy policy
          </Link>
          , only to run the features you use. Only upload photos, videos, music and text you have
          the right to use.
        </p>
      </Section>
      <Section title="AI-made content">
        <p>
          The AI can be wrong, and its work can resemble something that already exists. Check every
          post, price and claim before you approve it. You decide what gets published, and you are
          responsible for it.
        </p>
      </Section>
      <Section title="Fair use">
        <p>Don&apos;t use the app to:</p>
        <ul>
          <li>break the law, or Instagram&apos;s and Meta&apos;s rules;</li>
          <li>post spam, hate, harassment or false claims;</li>
          <li>copy other people&apos;s work or pretend to be someone else;</li>
          <li>break into the app, overload it or reach other people&apos;s data.</li>
        </ul>
        <p>An account that does this can be closed.</p>
      </Section>
      <Section title="No guarantees">
        <p>
          The app is provided as it is. It can have faults, be offline, change or stop at any time,
          and a scheduled post can fail or go out late. Keep your own copy of anything important. As
          far as the law allows, Krisha is not liable for losses from using the app.
        </p>
      </Section>
      <Section title="Instagram">
        <p>
          CreatorFlow AI is not made, sponsored or approved by Instagram or Meta. Instagram&apos;s
          own terms also apply to what you post.
        </p>
      </Section>
      <Section title="Stopping, changes and contact">
        <p>
          You can stop at any time and{' '}
          <Link to="/data-deletion" className="font-semibold text-primary-ink">
            delete your account
          </Link>
          . If these terms change, the date at the top changes too. Questions: <Mail />.
        </p>
      </Section>
    </LegalPage>
  )
}

export function DataDeletionPage() {
  return (
    <LegalPage title="Data deletion">
      <p className="mt-5">
        You can delete your CreatorFlow AI account and its data yourself, at any time.
      </p>
      <Section title="Delete your account in the app">
        <ol>
          <li>Sign in to CreatorFlow AI.</li>
          <li>
            Open{' '}
            <Link to="/settings#delete-account" className="font-semibold text-primary-ink">
              Settings
            </Link>{' '}
            and find <b>Delete account</b>.
          </li>
          <li>
            Choose <b>Delete my account</b>, enter your password and confirm.
          </li>
        </ol>
      </Section>
      <Section title="What is deleted">
        <ul>
          <li>Your name, email, password and notifications.</li>
          <li>
            Every workspace only you own: brands, documents, posts, images, reels, campaigns and
            competitor research. Your team loses access to it too.
          </li>
          <li>Your Instagram connection: the account details and the access token.</li>
        </ul>
        <p>
          The account and its data go at once; stored files follow within a few hours. This
          can&apos;t be undone. In a workspace owned by someone else, posts you wrote stay with that
          team, without your name.
        </p>
      </Section>
      <Section title="What is not deleted">
        <ul>
          <li>Posts already on Instagram. Delete those in the Instagram app.</li>
          <li>
            Copies in a manual database backup, if one was made while you had an account. Ask by
            email and your data is removed from it too.
          </li>
        </ul>
      </Section>
      <Section title="Only remove Instagram">
        <p>
          In Settings, under <b>Connected accounts</b>, choose <b>Disconnect</b>. The app deletes
          your Instagram details and token right away. You can also remove CreatorFlow AI in your
          Facebook settings, under <b>Business integrations</b>.
        </p>
      </Section>
      <Section title="Can't sign in?">
        <p>
          Email <Mail /> from the address you signed up with, with the subject &ldquo;Delete my
          data&rdquo;. It is deleted within 30 days and you get a reply when it&apos;s done.
        </p>
      </Section>
    </LegalPage>
  )
}
