# College Town Housing Market Analysis

[Live site](https://billyguyse.github.io/college-town-home-sales/)

A BDI 475 project for buyers and analysts comparing prices, contract speed, taxes and campus proximity. Explore a campus on the map, compare two cities or follow the ten questions. Copy the browser URL to share selections.

## Data and methods

The site reads the [original CSV](data/college_town_home_sales.csv). Each listing ID counts once, including shared addresses. Cities include state. Campus groups use university. Prices include $10,000 through $5 million, except for the unrestricted mean and median comparison, initial ranking and monthly counts. Medians use the middle value or midpoint. Rankings use descending means. Annual growth divides the median difference by the earlier median. Tax burden divides total tax by total price where 0 < tax < 10% of price.

Year and month use closing dates. Contract time requires both listing and contract dates and subtracts the former from the latter. Missing values stay unknown. Date coverage varies by city. Unreliable home type, zero floor areas and extreme lots are unused. Distances are straight-line miles. See the [description sheet](docs/data_description_sheet.md).

College-town home sales dataset, version 1.0 (2026). University of Illinois-Deloitte Foundation Center for Business Emerging Technologies. Public listings collected March 2026.

## Implementation

Static HTML, CSS and JavaScript with D3, TopoJSON Client, US Atlas state boundaries and Inter, bundled with licenses in assets. Developed with OpenAI Codex. GitHub Pages publishes the repository root on pushes to main. No build step.

Run python scripts/test_site.py with Python Playwright and Chromium available to check the website against the original SQLite copy.
