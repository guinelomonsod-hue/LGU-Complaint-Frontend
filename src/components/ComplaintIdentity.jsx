export default function ComplaintIdentity({ complaint, className = "" }) {
  if (complaint?.is_anonymous === true) {
    return (
      <p className={`text-xs text-slate-500 ${className}`}>Anonymous complainant</p>
    );
  }

  if (complaint?.is_anonymous !== false) {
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
