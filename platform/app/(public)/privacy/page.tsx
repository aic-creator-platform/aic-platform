import type { Metadata } from 'next';
import { OG_IMAGE } from '@/lib/site';

/* AIC Attribution's own privacy policy (supplied by AIC, 11 Dec 2026), set as written. Section 9 carries the
   #delete anchor that the data deletion status page links to. */

export const metadata: Metadata = {
  title: 'Privacy policy: AIC Creator Platform',
  description: 'What AIC collects, how it is used and shared, and the choices you have.',
  openGraph: {
    type: 'website',
    siteName: 'AIC Creator Platform',
    locale: 'en_US',
    title: 'Privacy policy: AIC Creator Platform',
    description: 'What AIC collects, how it is used and shared, and the choices you have.',
    images: [OG_IMAGE],
  },
};

const EMAIL = 'esarnooristani@apex-growth.com';
const Mail = () => (
  <a className="a-link" href={'mailto:' + EMAIL}>
    {EMAIL}
  </a>
);

export default function Page() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="t-public u-onNavy">
        <article className="u-container o-legal u-onLight">
          <h1 className="o-legal__title">Privacy Policy</h1>
          <p className="o-legal__meta">
            AIC Attribution
            <br />
            Effective Date: December 11, 2026
            <br />
            Website:{' '}
            <a className="a-link" href="https://aicattribution.com">
              https://aicattribution.com
            </a>
            <br />
            Platform:{' '}
            <a className="a-link" href="https://app.aicattribution.com">
              https://app.aicattribution.com
            </a>
          </p>

          <h2>1. Introduction</h2>
          <p>Welcome to AIC Attribution (“AIC,” “we,” “our,” or “us”).</p>
          <p>
            AIC Attribution is a software platform designed to help brands, agencies, and content creators manage
            influencer marketing campaigns, monitor creator performance, track attributable sales, and analyze marketing
            results across supported integrations.
          </p>
          <p>We respect your privacy and are committed to protecting the personal information entrusted to us.</p>
          <p>
            This Privacy Policy explains what information we collect, how we use it, when we share it, and the choices
            available to users of our websites and services.
          </p>
          <p>By using AIC Attribution, you acknowledge the practices described in this Privacy Policy.</p>

          <h2>2. Information We Collect</h2>
          <p>
            Depending on how you interact with our platform, we may collect the following categories of information.
          </p>
          <h3>A. Account Information</h3>
          <p>When you register for an account or use our services, we may collect:</p>
          <ul>
            <li>Your name and email address.</li>
            <li>Company, agency, or brand name.</li>
            <li>Account login and authentication information.</li>
            <li>Account preferences and settings.</li>
            <li>Your assigned role, permissions, and organizational relationships.</li>
          </ul>
          <h3>B. Creator and Campaign Information</h3>
          <p>When using AIC Attribution to manage marketing campaigns, we may process:</p>
          <ul>
            <li>Creator names, usernames, and public profile information.</li>
            <li>Social media account identifiers.</li>
            <li>Campaign participation and associated brands.</li>
            <li>Creator performance statistics.</li>
            <li>Attribution links, campaign identifiers, and referral information.</li>
            <li>Sales, orders, conversions, and commission calculations where supported.</li>
          </ul>
          <h3>C. Amazon Advertising and Attribution Data</h3>
          <p>
            When an authorized user connects an Amazon advertising account, we may access information permitted by the
            relevant Amazon APIs and the permissions granted, including:
          </p>
          <ul>
            <li>Advertising account identifiers and profiles.</li>
            <li>Campaign information and performance metrics.</li>
            <li>Advertising spend and campaign results.</li>
            <li>Attribution-related conversion and sales metrics, where available.</li>
            <li>Other advertising data required to provide requested reporting features.</li>
          </ul>
          <p>
            We access Amazon information only through authorized integrations and subject to applicable Amazon policies
            and permissions.
          </p>
          <p>
            AIC Attribution is an independent platform and is not affiliated with, endorsed by, or sponsored by Amazon.
          </p>
          <h3>D. Facebook and Instagram Data</h3>
          <p>
            When you choose to connect a Facebook or Instagram account, we may collect or access information authorized
            through Meta’s APIs, including:
          </p>
          <ul>
            <li>Facebook Page identifiers and names.</li>
            <li>Instagram professional account identifiers and usernames.</li>
            <li>Basic profile information.</li>
            <li>Content and media information available through authorized permissions.</li>
            <li>Engagement metrics, impressions, reach, and insights where permitted.</li>
            <li>Account connection status and related authorization information.</li>
          </ul>
          <p>
            We use this information to display creator analytics, support account connections, and provide performance
            reporting.
          </p>
          <p>We do not request your Facebook or Instagram password.</p>
          <p>
            You may disconnect supported accounts through available platform settings or through Meta’s account
            integration controls.
          </p>
          <h3>E. Discord Integration Data</h3>
          <p>
            If you connect Discord to AIC Attribution, we may process limited information necessary to provide the
            integration, such as:
          </p>
          <ul>
            <li>Discord user and server identifiers.</li>
            <li>Authorized channel identifiers.</li>
            <li>Integration configuration and permissions.</li>
            <li>Notifications and other data needed to support enabled Discord features.</li>
          </ul>
          <p>We access only information permitted by the authorization granted to our integration.</p>
          <h3>F. Technical and Usage Information</h3>
          <p>When you visit or use our services, we may automatically collect:</p>
          <ul>
            <li>IP address.</li>
            <li>Browser type and device information.</li>
            <li>Operating system.</li>
            <li>Pages and features accessed.</li>
            <li>Dates and times of platform activity.</li>
            <li>Diagnostic information and error logs.</li>
            <li>Cookies and similar technologies used for authentication, security, and functionality.</li>
          </ul>
          <h3>G. Billing Information</h3>
          <p>
            If AIC Attribution offers paid subscriptions, we may collect subscription status, billing contact
            information, payment history, and transaction identifiers.
          </p>
          <p>
            Payment card details may be processed by third-party payment providers. We do not intend to store complete
            payment card numbers on our servers.
          </p>

          <h2>3. How We Use Your Information</h2>
          <p>We use collected information to:</p>
          <ol>
            <li>Create, authenticate, and manage user accounts.</li>
            <li>Operate and maintain the AIC Attribution platform.</li>
            <li>Connect authorized Amazon, Facebook, Instagram, and Discord accounts.</li>
            <li>Display analytics, attribution metrics, and campaign performance.</li>
            <li>Track creator participation, conversions, and commission-related reporting.</li>
            <li>Provide customer support and respond to inquiries.</li>
            <li>Monitor service reliability, prevent fraud, and protect account security.</li>
            <li>Improve platform functionality and user experience.</li>
            <li>Manage subscriptions, payments, and service-related communications.</li>
            <li>Comply with applicable legal obligations and enforce our agreements.</li>
          </ol>
          <p>We do not sell personal information to third-party advertisers.</p>

          <h2>4. Legal Bases for Processing</h2>
          <p>Where applicable privacy laws require a legal basis, we process personal information based on:</p>
          <ul>
            <li>
              <strong>Contractual necessity:</strong> To provide services requested by users.
            </li>
            <li>
              <strong>Legitimate interests:</strong> To secure, maintain, and improve the platform.
            </li>
            <li>
              <strong>Consent:</strong> Where required for particular integrations, cookies, or other activities.
            </li>
            <li>
              <strong>Legal obligations:</strong> To comply with applicable laws and lawful requests.
            </li>
          </ul>
          <p>Users may withdraw consent where processing is based on consent, subject to applicable limitations.</p>

          <h2>5. Third-Party Integrations</h2>
          <p>AIC Attribution integrates with external services, which may include:</p>
          <ul>
            <li>Amazon Ads and Amazon Attribution.</li>
            <li>Meta platforms, including Facebook and Instagram.</li>
            <li>Discord.</li>
            <li>Cloudflare.</li>
            <li>Supabase.</li>
            <li>Resend.</li>
            <li>Payment processing providers, where enabled.</li>
          </ul>
          <p>These providers may process information under their own privacy policies and contractual terms.</p>
          <p>
            Connecting an external account authorizes AIC Attribution to access only the information permitted by the
            permissions and authorizations granted.
          </p>
          <p>We do not control the privacy practices of third-party services.</p>

          <h2>6. How We Share Information</h2>
          <p>We may disclose information to:</p>
          <p>
            <strong>Service providers:</strong> Companies providing hosting, databases, email delivery, security,
            analytics, and payment processing.
          </p>
          <p>
            <strong>Authorized organization members:</strong> Brands, agencies, managers, or creators who are permitted
            to view information through their assigned platform roles.
          </p>
          <p>
            <strong>Connected platforms:</strong> External services when necessary to carry out a user-authorized
            integration.
          </p>
          <p>
            <strong>Legal authorities:</strong> When required by applicable law, valid legal process, or to protect the
            rights and security of users and our services.
          </p>
          <p>
            <strong>Business successors:</strong> In connection with a merger, acquisition, restructuring, or transfer
            of business assets, subject to applicable law.
          </p>
          <p>
            We do not share connected social media data with unrelated third parties for their independent advertising
            purposes.
          </p>

          <h2>7. Data Storage and Security</h2>
          <p>
            We use administrative, technical, and organizational safeguards designed to protect personal information.
          </p>
          <p>These may include:</p>
          <ul>
            <li>Encrypted communications using HTTPS.</li>
            <li>Authentication and role-based access controls.</li>
            <li>Restricted access to sensitive systems.</li>
            <li>Secure handling of API credentials and access tokens.</li>
            <li>Monitoring, backups, and security maintenance.</li>
          </ul>
          <p>
            No electronic storage or transmission system is completely secure, and we cannot guarantee absolute
            security.
          </p>

          <h2>8. Data Retention</h2>
          <p>
            We retain personal information for as long as reasonably necessary to provide our services, fulfill
            legitimate business purposes, resolve disputes, maintain security, and comply with applicable legal
            obligations.
          </p>
          <p>
            When information is no longer required, we will delete or de-identify it in accordance with applicable
            requirements, subject to legitimate retention exceptions.
          </p>
          <p>
            Data received through third-party integrations is subject to applicable platform requirements and any
            shorter retention or deletion periods they impose.
          </p>

          <h2 id="delete">9. Account Disconnection and Data Deletion</h2>
          <p>Users may request deletion of their personal information or disconnect authorized integrations.</p>
          <p>To request data deletion, email:</p>
          <p>
            <Mail />
          </p>
          <p>
            Please include the email address associated with your AIC Attribution account and describe the information
            you would like deleted.
          </p>
          <p>We may need to verify your identity before processing your request.</p>
          <p>
            Upon receiving a verified request, we will delete or de-identify eligible personal information, subject to
            legal, security, contractual, or other permitted retention requirements.
          </p>
          <p>
            When a Facebook or Instagram integration is removed or a valid deletion request is received through Meta, we
            will process the associated data in accordance with applicable Meta Platform Terms and legal requirements.
          </p>

          <h2>10. Your Privacy Rights</h2>
          <p>Depending on your location and applicable law, you may have the right to:</p>
          <ul>
            <li>Request access to your personal information.</li>
            <li>Request correction of inaccurate information.</li>
            <li>Request deletion of eligible information.</li>
            <li>Request a copy of certain personal information.</li>
            <li>Object to or restrict certain processing.</li>
            <li>Withdraw consent where applicable.</li>
            <li>Appeal certain decisions regarding privacy requests.</li>
          </ul>
          <p>
            To exercise these rights, contact us at <Mail />.
          </p>
          <p>We will respond within the timeframes required by applicable law.</p>

          <h2>11. Cookies and Similar Technologies</h2>
          <p>AIC Attribution may use cookies or similar technologies for:</p>
          <ul>
            <li>User authentication and session management.</li>
            <li>Security and fraud prevention.</li>
            <li>Saving user preferences.</li>
            <li>Understanding platform performance.</li>
          </ul>
          <p>
            Where legally required, we will request consent before using nonessential cookies or similar technologies.
          </p>
          <p>
            Users may also manage cookies through their browser settings, although disabling certain cookies may affect
            platform functionality.
          </p>

          <h2>12. International Data Transfers</h2>
          <p>
            Our service providers may process or store information in countries other than the country in which a user
            resides.
          </p>
          <p>Where required, we will use appropriate safeguards for international transfers of personal information.</p>

          <h2>13. Children’s Privacy</h2>
          <p>AIC Attribution is intended for business users and individuals aged 18 or older.</p>
          <p>We do not knowingly collect personal information directly from children under 13.</p>
          <p>
            If we learn that we have collected such information without an appropriate legal basis, we will take
            reasonable steps to delete it.
          </p>

          <h2>14. Changes to This Privacy Policy</h2>
          <p>
            We may update this Privacy Policy periodically to reflect changes in our services, technology, legal
            obligations, or data processing practices.
          </p>
          <p>When we make changes, we will update the effective date at the top of this document.</p>
          <p>Where required by law, we will provide additional notice of material changes.</p>

          <h2>15. Contact Us</h2>
          <p>For privacy questions, data access requests, deletion requests, or other concerns, contact:</p>
          <p>
            AIC Attribution
            <br />
            Website:{' '}
            <a className="a-link" href="https://aicattribution.com">
              https://aicattribution.com
            </a>
            <br />
            Email: <Mail />
          </p>
          <p>We will review and respond to privacy-related inquiries in accordance with applicable law.</p>
        </article>
      </div>
    </main>
  );
}
