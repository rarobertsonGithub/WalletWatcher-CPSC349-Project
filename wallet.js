"use strict";

// The versioned localStorage key holds one wallet per browser origin.
// Transactions store positive integer cents and a kind that determines their sign.
// Limits store integer cents by spending category and apply each month.
const storageKey = "wallet-watcher.v1";
// Expenses and income use separate category lists. The expense list also drives
// budget controls, analytics rows, and category matching in the assistant.
const spendingCategories = ["Housing", "Food", "Transport", "Other"];
const incomeCategories = ["Income", "Gift", "Other"];
// Format values consistently as US dollars at the point where they are displayed.
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// Each HTML body identifies which page this shared script should initialize.
const page = document.body.dataset.page;

// Build the date input value from local calendar fields so the default follows
// the user’s day even when their local date differs from UTC.
function localDate() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

// The first seven characters are the YYYY-MM prefix used to filter transactions.
function currentMonth() {
    return localDate().slice(0, 7);
}

// Look up a page element by its HTML ID for rendering or event registration.
function byId(id) {
    return document.getElementById(id);
}

// Reveal the status region when storage access or parsing throws an error.
function storageWarning() {
    const status = byId("storage-status");
    status.textContent = "Wallet data could not be saved or loaded. Changes in this tab may be lost when you leave.";
    status.hidden = false;
}

// Load the saved JSON snapshot. Start with an empty wallet when there is no
// entry, or after showing a warning if the snapshot could not be loaded.
function readWallet() {
    try {
        const saved = localStorage.getItem(storageKey);
        if (saved !== null) return JSON.parse(saved);
    } catch {
        storageWarning();
    }
    return { transactions: [], limits: {} };
}

// Keep the current snapshot in memory so handlers and renderers share it.
let wallet = readWallet();

// Write the entire snapshot back to localStorage. If writing fails, the current
// tab still has its in-memory changes and shows the storage warning.
function saveWallet() {
    try {
        localStorage.setItem(storageKey, JSON.stringify(wallet));
    } catch {
        storageWarning();
    }
}

// Convert integer cents to dollars only for display.
function money(cents) {
    return currency.format(cents / 100);
}

// Calculate income, expenses, and per-category expense totals in cents.
// Omit the month argument to include the entire transaction history.
function summarize(month) {
    const totals = {
        income: 0,
        expenses: 0,
        categories: Object.fromEntries(spendingCategories.map(category => [category, 0])),
    };

    // Compare the date prefix directly because transaction dates use YYYY-MM-DD.
    // Only expense transactions contribute to the category totals.
    for (const transaction of wallet.transactions) {
        if (month && !transaction.date.startsWith(`${month}-`)) continue;
        if (transaction.kind === "income") {
            totals.income += transaction.cents;
        } else {
            totals.expenses += transaction.cents;
            totals.categories[transaction.category] += transaction.cents;
        }
    }

    return totals;
}

// Build the status text shared by Home and the assistant. An undefined limit
// means no budget has been set, while zero is a valid limit.
// Check overspending and exact equality before the 80 percent warning.
function budgetMessage(category, spent, limit) {
    if (limit === undefined) return `${category}: ${money(spent)} spent. No limit set.`;

    const remaining = limit - spent;
    const usage = `${category}: ${money(spent)} spent of ${money(limit)}.`;
    if (remaining < 0) return `${usage} Over budget by ${money(-remaining)}.`;
    if (remaining === 0) return `${usage} Limit reached.`;
    if (spent >= limit * 0.8) return `${usage} Near limit, with ${money(remaining)} left.`;
    return `${usage} ${money(remaining)} left.`;
}

// Replace all current options with the categories available for this control.
function populateCategories(select, categories) {
    select.replaceChildren(...categories.map(category => new Option(category, category)));
}

// Refresh the summary cards, transaction table, and monthly budget list.
// The balance covers all dates, while the other cards use the current month.
function renderHome() {
    const allTime = summarize();
    const month = summarize(currentMonth());
    byId("balance").textContent = money(allTime.income - allTime.expenses);
    byId("month-income").textContent = money(month.income);
    byId("month-expenses").textContent = money(month.expenses);

    // Sort a copy newest date first. Reversing before the stable sort puts the
    // most recently added entry first when dates are equal.
    const rows = [...wallet.transactions].reverse().sort((a, b) => b.date.localeCompare(a.date));
    byId("empty-transactions").hidden = rows.length > 0;
    byId("transaction-list").replaceChildren(...rows.map(transaction => {
        const row = document.createElement("tr");
        const signedAmount = transaction.kind === "income"
            ? `+${money(transaction.cents)}`
            : money(-transaction.cents);
        // Assign cell text directly so descriptions are displayed as plain text.
        for (const value of [transaction.date, transaction.description, transaction.category, signedAmount]) {
            row.insertCell().textContent = value;
        }
        row.lastElementChild.className = transaction.kind;
        return row;
    }));

    // Compare each category’s current-month spending against its saved limit.
    // The alert class emphasizes entries starting at 80 percent of the limit.
    byId("budget-summary").replaceChildren(...spendingCategories.map(category => {
        const item = document.createElement("li");
        const spent = month.categories[category];
        const limit = wallet.limits[category];
        item.textContent = budgetMessage(category, spent, limit);
        item.classList.toggle("budget-alert", limit !== undefined && spent >= limit * 0.8);
        return item;
    }));
}

// Connect the transaction and budget forms, render the initial view, and
// return a callback that refreshes it after storage changes in another tab.
function setupHome() {
    const transactionForm = byId("transaction-form");
    const { description, kind, category, amount, date } = transactionForm.elements;
    // Refresh the category choices whenever the transaction type changes.
    const updateCategories = () => populateCategories(category, kind.value === "expense"
        ? spendingCategories : incomeCategories);
    kind.addEventListener("change", updateCategories);
    updateCategories();
    date.value = localDate();
    // Clear the previous whitespace validation error when the user edits the field.
    description.addEventListener("input", () => description.setCustomValidity(""));

    // Intercept a valid form submission so the page stays in place. The browser
    // checks the HTML constraints, and the handler also rejects whitespace-only text.
    transactionForm.addEventListener("submit", event => {
        event.preventDefault();
        const name = description.value.trim();
        if (!name) {
            description.setCustomValidity("Enter a description.");
            description.reportValidity();
            return;
        }

        // Convert the typed dollar amount to cents before adding the transaction.
        // Save it, restore the form defaults, and refresh the totals and history.
        wallet.transactions.push({
            description: name,
            kind: kind.value,
            category: category.value,
            cents: Math.round(amount.valueAsNumber * 100),
            date: date.value,
        });
        saveWallet();
        transactionForm.reset();
        updateCategories();
        date.value = localDate();
        renderHome();
        byId("transaction-status").textContent = `Added ${name}.`;
    });

    const budgetForm = byId("budget-form");
    const budgetCategory = budgetForm.elements.category;
    const limit = budgetForm.elements.limit;
    populateCategories(budgetCategory, spendingCategories);
    // Show the selected category’s saved limit in dollars and enable removal when
    // a limit exists. An unset limit leaves the input empty.
    const fillBudget = () => {
        const savedLimit = wallet.limits[budgetCategory.value];
        limit.value = savedLimit === undefined ? "" : savedLimit / 100;
        byId("remove-limit").disabled = savedLimit === undefined;
    };

    // Loading a different category also clears feedback left by the previous edit.
    budgetCategory.addEventListener("change", () => {
        fillBudget();
        byId("budget-status").textContent = "";
    });
    // Store the selected category’s monthly limit in cents and refresh its status.
    budgetForm.addEventListener("submit", event => {
        event.preventDefault();
        wallet.limits[budgetCategory.value] = Math.round(limit.valueAsNumber * 100);
        saveWallet();
        fillBudget();
        renderHome();
        byId("budget-status").textContent = `Saved the monthly limit for ${budgetCategory.value}.`;
    });
    // Delete the category’s limit so the summary returns to the unset state.
    byId("remove-limit").addEventListener("click", () => {
        delete wallet.limits[budgetCategory.value];
        saveWallet();
        fillBudget();
        renderHome();
        byId("budget-status").textContent = `Removed the monthly limit for ${budgetCategory.value}.`;
    });

    const refreshHome = () => {
        fillBudget();
        renderHome();
    };

    byId("clear-wallet").addEventListener("click", () => {
        if (!window.confirm("Permanently delete all saved transactions and budget limits from this browser?")) return;

        const status = byId("clear-wallet-status");
        try {
            localStorage.removeItem(storageKey);
        } catch {
            status.textContent = "Could not clear local data.";
            return;
        }

        wallet = { transactions: [], limits: {} };
        byId("storage-status").hidden = true;
        byId("transaction-status").textContent = "";
        byId("budget-status").textContent = "";
        refreshHome();
        status.textContent = "Local wallet data cleared.";
    });

    refreshHome();
    return refreshHome;
}

// Start with the current month. The same renderer handles month selection
// and wallet changes from other tabs.
function setupAnalytics() {
    const month = byId("analytics-month");
    month.value = currentMonth();
    function render() {
        // Skip rendering while the month field is empty or incomplete.
        if (!/^[0-9]{4,}-(0[1-9]|1[0-2])$/.test(month.value)) return;

        const totals = summarize(month.value);
        byId("analytics-income").textContent = money(totals.income);
        byId("analytics-expenses").textContent = money(totals.expenses);
        byId("analytics-net").textContent = money(totals.income - totals.expenses);

        // Compare each category’s spending with its recurring monthly limit.
        byId("category-breakdown").replaceChildren(...spendingCategories.map(category => {
            const spent = totals.categories[category];
            const limit = wallet.limits[category];
            const group = document.createElement("div");
            const label = document.createElement("p");
            const track = document.createElement("div");
            const bar = document.createElement("div");
            const percentUsed = limit > 0 ? spent / limit * 100 : null;
            label.textContent = budgetMessage(category, spent, limit);
            if (percentUsed !== null) label.textContent += ` (${percentUsed.toFixed(1)}% used)`;
            track.className = "progress";
            // Hide the decorative bar from assistive technology because the label already
            // contains its value.
            track.setAttribute("aria-hidden", "true");
            bar.className = `${category.toLowerCase()}-used`;
            const fill = percentUsed ?? (limit === 0 && spent > 0 ? 100 : 0);
            bar.style.width = `${Math.min(fill, 100)}%`;
            track.append(bar);
            group.append(label, track);
            return group;
        }));
    }
    month.addEventListener("input", render);
    render();
    return render;
}

// Choose the first matching keyword rule and generate a reply from wallet data.
// Balance uses all logged transactions. The other summaries use the current month.
function assistantReply(question) {
    const prompt = question.toLowerCase();
    const month = summarize(currentMonth());

    if (/\bbalance\b/.test(prompt)) {
        const allTime = summarize();
        return `Your logged balance is ${money(allTime.income - allTime.expenses)}.`;
    }

    // Match whole category names before broader budget or spending keywords.
    const category = spendingCategories.find(name => new RegExp(`\\b${name.toLowerCase()}\\b`).test(prompt));
    if (category) return budgetMessage(category, month.categories[category], wallet.limits[category]);

    // General budget questions report only categories with saved limits.
    if (/\b(budget|budgets|limit|limits)\b/.test(prompt)) {
        const tracked = spendingCategories.filter(name => wallet.limits[name] !== undefined);
        if (!tracked.length) return "You can set monthly limits for Housing, Food, Transport, and Other on the home page.";
        return tracked.map(name => budgetMessage(name, month.categories[name], wallet.limits[name])).join(" ");
    }

    // Use monthly income minus expenses to describe what remains in the log.
    if (/\b(save|saving|savings|left|afford)\b/.test(prompt)) {
        const net = month.income - month.expenses;
        if (!month.income && !month.expenses) return "Log income and expenses to see what you have left this month.";
        if (net <= 0) return `Your monthly income minus expenses is ${money(net)}. Review your largest expenses before setting a savings target.`;
        return `Your logged income exceeds expenses by ${money(net)} this month. Check upcoming bills before deciding how much to set aside.`;
    }

    // Report total monthly expenses and find the largest category. When categories
    // tie, the first one in the configured order wins.
    if (/\b(spend|spending|spent|expense|expenses)\b/.test(prompt)) {
        if (!month.expenses) return "You have no expenses logged this month.";
        const largest = spendingCategories.reduce((top, name) => month.categories[name] > month.categories[top] ? name : top);
        return `You spent ${money(month.expenses)} this month. Your largest category is ${largest} at ${money(month.categories[largest])}.`;
    }

    if (/\b(income|earn|earned)\b/.test(prompt)) return `You logged ${money(month.income)} in income this month.`;

    return 'Try asking “Where did I spend the most?” or “Am I over budget?”';
}

// Connect the question form. Messages are appended as plain text and live only
// in the open page. Each new question reads the current wallet snapshot.
function setupAssistant() {
    const form = byId("assistant-form");
    const question = form.elements.question;
    question.addEventListener("input", () => question.setCustomValidity(""));
    form.addEventListener("submit", event => {
        event.preventDefault();
        const prompt = question.value.trim();
        if (!prompt) {
            question.setCustomValidity("Enter a question.");
            question.reportValidity();
            return;
        }

        const userMessage = document.createElement("p");
        const reply = document.createElement("p");
        userMessage.textContent = `You: ${prompt}`;
        reply.textContent = `Wallet Watcher: ${assistantReply(prompt)}`;
        byId("assistant-log").append(userMessage, reply);
        form.reset();
        question.focus();
    });
}

// Run the setup function for this page and keep its optional refresh callback.
// The assistant has no view to refresh until another question is submitted.
const refreshPage = { index: setupHome, analytics: setupAnalytics, assistant: setupAssistant }[page]();
// Other tabs on the same origin can update the wallet. Reload the snapshot
// when its key changes or when the storage area is cleared (a null key).
window.addEventListener("storage", event => {
    if (event.key === storageKey || event.key === null) {
        wallet = readWallet();
        refreshPage?.();
    }
});
