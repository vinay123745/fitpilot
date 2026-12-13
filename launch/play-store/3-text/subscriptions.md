# Subscriptions (Play Console → Monetize with Play → Products → Subscriptions)

Create six subscriptions. **The product IDs must match exactly**, because the app looks them up by these IDs. Each
gets one auto-renewing base plan. Set the US price, then use "Update prices" for other countries and set India as below.

| Product ID | Name | Base plan ID | Renews | US price | India |
|---|---|---|---|---|---|
| `pro_monthly` | Calros Pro Monthly | `monthly` | every month | US$3 | ₹269 |
| `pro_yearly` | Calros Pro Yearly | `yearly` | every year | US$25 | ₹2,199 |
| `formcheck_monthly` | Calros Pro + Form Check Monthly | `monthly` | every month | US$5 | ₹449 |
| `formcheck_yearly` | Calros Pro + Form Check Yearly | `yearly` | every year | US$40 | ₹3,599 |
| `formcheck_unlimited_monthly` | Calros Pro + Unlimited Form Check Monthly | `monthly` | every month | US$25 | ₹2,199 |
| `formcheck_unlimited_yearly` | Calros Pro + Unlimited Form Check Yearly | `yearly` | every year | US$120 | ₹10,699 |

Benefits to list on each (Play shows up to 4):
- Pro: "50 AI coach prompts a day", "Workout plans and AI coach", "No ads"
- Pro + Form Check: "100 AI prompts a day", "10 form checks a month", "Everything in Pro"
- Pro + Unlimited Form Check: "100 AI prompts a day", "Unlimited form checks", "Everything in Pro"

**Activate** every base plan. A plan that isn't active doesn't appear in the app.

Before charging real money, add License testers (Play Console → Settings → License testing: your Gmail) to buy test
subscriptions, and set up purchase checks (`DEPLOY.md`, section 5).
