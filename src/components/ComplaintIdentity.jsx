export default function ComplaintIdentity({ complaint, className = "" }) {
  const anonymity = complaint?.is_anonymous;

  if (anonymity === true || anonymity === 1 || anonymity === "1") {
    return (
      <p className={`text-xs text-slate-500 ${className}`}>Anonymous complainant</p>
    );
  }

  if (anonymity !== false && anonymity !== 0 && anonymity !== "0") {
    return (
      <p className={`text-xs text-slate-500 ${className}`}>
        Citizen information unavailable
      </p>
    );
  }

  return (
    <div className={`mt-2 min-w-0 text-xs ${className}`}>
      <p className="truncate font-medium text-slate-700">
        {complaint.citizen?.full_name || "Citizen"}
      </p>
      <p className="truncate text-slate-500">
        {complaint.citizen?.email || "Email unavailable"}
      </p>
    </div>
  );
}
