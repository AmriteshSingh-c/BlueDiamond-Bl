/*eslint-disable*/
import React, { useState, useEffect, useRef } from "react";
import Account from "../Account";
import { UserAuth } from "../../context/AuthContext";
import { approveJob, requestRevision, revokeApproval, subscribeAllJobs } from "../../services/jobs";
import { sendRevisionNotice } from "../../services/notifications";
import { generatePassword, inviteUser, sendPasswordReset, setActive, setRole, subscribeUsers } from "../../services/users";
import { messageOf } from "../../services/errors";
import TemplateDesigner from "../Designer/TemplateDesigner";
import SignatureManager from "../Signature/SignatureManager";
import { JobPages, ScaledBox, sheetsOf } from "../PagePreview/PagePreview";
import { useTemplates } from "../../hooks/useTemplates";
import { useSignature } from "../../hooks/useSignature";
import { useStamp } from "../../hooks/useStamp";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import AdminList from "../AdminList";

const Admin = () => {
  const { user, role, loading } = UserAuth();
  const [BlDrafts, setBlDrafts] = useState([]);
  const [currJobSnapshot, setCurrJob] = useState({});
  const [SearchText, setSearchText] = useState("");
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [approvalSnapshot, setSelectedApprovalJob] = useState(null);
  const [activeAdminSection, setActiveAdminSection] = useState("document-setup");
  const [menuOpen, setMenuOpen] = useState(true);
  const [showRevisionModal, setShowRevisionModal] = useState(false);
  const [revisionDraft, setRevisionDraft] = useState(null);
  const [revisionComment, setRevisionComment] = useState("");
  const [revisionRecipient, setRevisionRecipient] = useState("");
  const [pendingPage, setPendingPage] = useState(1);
  const [approvedPage, setApprovedPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const pageSizeOptions = [10, 20, 30, 50];
  const [people, setPeople] = useState([]);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState(() => generatePassword());
  const [newUserRole, setNewUserRole] = useState("user");
  const [selectedUserEmail, setSelectedUserEmail] = useState("");

  const { get: getTemplate } = useTemplates();
  const signatureSrc = useSignature();
  const stampSrc = useStamp();

  // Admin-only listeners: never started for anybody else (or while the profile is loading).
  useEffect(() => {
    if (role !== "admin") return undefined;
    return subscribeAllJobs(setBlDrafts, (err) => toast("Could not load jobs: " + err.message));
  }, [role]);

  useEffect(() => {
    if (role !== "admin") return undefined;
    return subscribeUsers(setPeople, (err) => toast("Could not load the team: " + err.message));
  }, [role]);

  // The open job and the review window always show the CURRENT document, so the admin
  // can never approve content that was changed after it was opened.
  const live = (snapshot) =>
    snapshot && snapshot._id ? BlDrafts.find((d) => d._id === snapshot._id) || snapshot : snapshot;
  const currJob = live(currJobSnapshot);
  const selectedApprovalJob = live(approvalSnapshot);

  useEffect(() => {
    setPendingPage(1);
    setApprovedPage(1);
  }, [pageSize, SearchText]);

  const pendingDrafts = Array.isArray(BlDrafts)
    ? BlDrafts.filter((draft) => draft.sign === "false" || draft.sign === false)
    : [];

  const approvedDrafts = Array.isArray(BlDrafts)
    ? BlDrafts.filter((draft) => draft.sign === "true" || draft.sign === true)
    : [];

  const filteredPendingDrafts = pendingDrafts.filter((draft) => {
    const query = (SearchText || "").trim().toLowerCase();
    if (!query) return true;
    return (draft.JobNo || "").toLowerCase().includes(query) || (draft.Consignor || "").toLowerCase().includes(query);
  });

  const filteredApprovedDrafts = approvedDrafts.filter((draft) => {
    const query = (SearchText || "").trim().toLowerCase();
    if (!query) return true;
    return (draft.JobNo || "").toLowerCase().includes(query) || (draft.Consignor || "").toLowerCase().includes(query);
  });

  const totalPendingPages = Math.max(1, Math.ceil(filteredPendingDrafts.length / pageSize));
  const totalApprovedPages = Math.max(1, Math.ceil(filteredApprovedDrafts.length / pageSize));

  // Approving the last row of the last page must not leave the view on a page that no longer exists.
  useEffect(() => {
    setPendingPage((page) => Math.min(page, totalPendingPages));
    setApprovedPage((page) => Math.min(page, totalApprovedPages));
  }, [totalPendingPages, totalApprovedPages]);

  const paginatedPendingDrafts = filteredPendingDrafts.slice(
    (pendingPage - 1) * pageSize,
    pendingPage * pageSize
  );

  const paginatedApprovedDrafts = filteredApprovedDrafts.slice(
    (approvedPage - 1) * pageSize,
    approvedPage * pageSize
  );

  const activeStaff = people.filter((entry) => entry.role === "user" && entry.active);
  const activeRevisionUsers = activeStaff.map((entry) => entry.email);

  const handleSign = async () => {
    if (!currJob._id) {
      toast("Please Preview First");
      return;
    }
    try {
      await approveJob(currJob._id, user.email);
      toast("Placed Sign and Saved SuccessFully");
    } catch (error) {
      toast("Could not approve: " + messageOf(error));
    }
  };

  const handleClick = (draft) => {
    setCurrJob(draft);
    setSelectedApprovalJob(draft);
    setShowApprovalModal(true);
  };

  const handleApproveJob = async (draft) => {
    if (!draft?._id) {
      toast("Select a valid job to approve.");
      return;
    }
    try {
      await approveJob(draft._id, user.email);
      toast(`Job ${draft.JobNo} approved successfully`);
    } catch (error) {
      toast("Could not approve: " + messageOf(error));
    }
  };

  const handleSendForRevision = async (draft) => {
    if (!draft?._id) {
      toast("Select a valid job to send back for revision.");
      return;
    }
    const to = activeStaff.find(
      (entry) => entry.email === (revisionRecipient || activeRevisionUsers[0])
    );
    if (!to) {
      toast("Select an active user to send the revision request to.");
      return;
    }
    try {
      // The B/L moves to the chosen person (so they can see and edit it), then they are told.
      await requestRevision(draft._id, {
        toUid: to.uid,
        toEmail: to.email,
        comment: revisionComment.trim(),
        jobKey: draft.jobKey,
      });
      await sendRevisionNotice({
        job: draft,
        to,
        comment: revisionComment.trim(),
        adminEmail: user.email,
      });
      setShowRevisionModal(false);
      setRevisionDraft(null);
      setRevisionComment("");
      setRevisionRecipient("");
      toast(`Revision requested for ${draft.JobNo}`);
    } catch (error) {
      toast("Could not request the revision: " + messageOf(error));
    }
  };

  const closeApprovalModal = () => {
    setShowApprovalModal(false);
    setSelectedApprovalJob(null);
  };

  const handleSubmit = () => {
    setPendingPage(1);
    setApprovedPage(1);

    const query = (SearchText || "").trim();
    if (!query) {
      return;
    }

    const needle = query.toLowerCase();
    const match = [...pendingDrafts, ...approvedDrafts].find(
      (draft) =>
        (draft.JobNo || "").toLowerCase().includes(needle) ||
        (draft.Consignor || "").toLowerCase().includes(needle)
    );

    if (match) {
      setCurrJob(match);
      toast(`Showing results for ${match.JobNo}`);
      return;
    }

    toast("No matching job found in the approval queue");
  };

  const handleAddLocalUser = async () => {
    if (!newUserEmail.trim() || !newUserPassword.trim()) {
      toast("Email and password are required.");
      return;
    }
    try {
      await inviteUser(user, { email: newUserEmail, role: newUserRole, password: newUserPassword });
      toast(`User added. Give them the temporary password: ${newUserPassword}`);
      setNewUserEmail("");
      setNewUserPassword(generatePassword());
      setNewUserRole("user");
    } catch (error) {
      toast(error.message || "Unable to add user");
    }
  };

  const handleSendReset = async () => {
    if (!selectedUserEmail) {
      toast("Select a user first.");
      return;
    }
    try {
      await sendPasswordReset(selectedUserEmail);
      setSelectedUserEmail("");
      toast("Password reset e-mail sent");
    } catch (error) {
      toast(error.message || "Unable to send the reset e-mail");
    }
  };

  const handleSetActive = async (entry, active) => {
    try {
      await setActive(entry.uid, active);
      toast(active ? "User activated" : "User deactivated. They no longer have access.");
    } catch (error) {
      toast(error.message || "Unable to update the user");
    }
  };

  const handleSetRole = async (entry, nextRole) => {
    try {
      await setRole(entry.uid, nextRole);
      toast("Role updated");
    } catch (error) {
      toast(error.message || "Unable to update the role");
    }
  };

  if (loading) {
    return <p className="py-10 text-center text-slate-500">Loading…</p>;
  }

  if (user && role === "admin") {
    return (
      <div className="pb-10">
        <ToastContainer
          position="top-center"
          autoClose={5000}
          hideProgressBar={false}
          newestOnTop={false}
          closeOnClick
          rtl={false}
          pauseOnFocusLoss
          draggable
          pauseOnHover
          theme="dark"
        />

        <Account />
        <div className="mx-auto max-w-[1600px] px-4 pt-4">
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 lg:hidden"
              aria-label={menuOpen ? "Collapse menu" : "Expand menu"}
            >
              <span>{menuOpen ? "Close" : "Menu"}</span>
              <span>☰</span>
            </button>

            <nav className={`${menuOpen ? "flex" : "hidden"} flex-wrap items-center gap-2 lg:flex`}>
              {[
                  { key: "document-setup", label: "Document setup" },
                  { key: "signature", label: "Sign & stamp" },
                  { key: "approval-queue", label: "Approval queue" },
                  { key: "user-management", label: "User management" },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveAdminSection(item.key)}
                  className={`rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                      activeAdminSection === item.key
                        ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="ml-auto rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">
              {pendingDrafts.length} pending
            </div>
          </div>

        <div className="space-y-6">

          {activeAdminSection === "document-setup" ? (
            <TemplateDesigner />
          ) : activeAdminSection === "signature" ? (
            <SignatureManager />
          ) : activeAdminSection === "user-management" ? (
            <div className="space-y-6">
              <div className="panel">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-600">Section 3</p>
                    <h3 className="mt-1 text-xl font-bold text-slate-900">User management</h3>
                  </div>
                </div>

                <div className="grid gap-6 xl:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <h4 className="text-lg font-bold text-slate-900">Add user</h4>
                    <div className="mt-4 space-y-3">
                      <input
                        type="email"
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                        className="input-field"
                        placeholder="user@company.com"
                      />
                      <input
                        type="text"
                        value={newUserPassword}
                        onChange={(e) => setNewUserPassword(e.target.value)}
                        className="input-field font-mono"
                        placeholder="Temporary password (min 8 characters)"
                        aria-label="Temporary password"
                      />
                      <select
                        value={newUserRole}
                        onChange={(e) => setNewUserRole(e.target.value)}
                        className="input-field"
                      >
                        <option value="user">Staff</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button type="button" onClick={handleAddLocalUser} className="primary-button w-full">Add user</button>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <h4 className="text-lg font-bold text-slate-900">Send password reset e-mail</h4>
                    <div className="mt-4 space-y-3">
                      <select
                        value={selectedUserEmail}
                        onChange={(e) => setSelectedUserEmail(e.target.value)}
                        className="input-field"
                      >
                        <option value="">Select user</option>
                        {people.map((entry) => (
                          <option key={entry.uid} value={entry.email}>{entry.email}</option>
                        ))}
                      </select>
                      <button type="button" onClick={handleSendReset} className="secondary-button w-full">Send reset e-mail</button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="panel">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Access list</p>
                    <h3 className="mt-1 text-xl font-bold text-slate-900">Users</h3>
                  </div>
                </div>

                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-sm text-slate-700">
                      <thead className="bg-violet-50 text-xs uppercase tracking-[0.15em] text-violet-700">
                        <tr>
                          <th className="px-4 py-3">Email</th>
                          <th className="px-4 py-3">Role</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {people.length ? (
                          people.map((entry) => {
                            const me = entry.uid === user.uid;
                            return (
                              <tr key={entry.uid} className="border-t border-slate-200 hover:bg-slate-50">
                                <td className="px-4 py-3 font-medium text-slate-900">{entry.email}</td>
                                <td className="px-4 py-3">
                                  <select
                                    aria-label={`Role for ${entry.email}`}
                                    value={entry.role}
                                    disabled={me}
                                    onChange={(e) => handleSetRole(entry, e.target.value)}
                                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm"
                                  >
                                    <option value="user">Staff</option>
                                    <option value="admin">Admin</option>
                                  </select>
                                </td>
                                <td className="px-4 py-3">{entry.active ? "Active" : "Deactivated"}</td>
                                <td className="px-4 py-3 text-right">
                                  {entry.active ? (
                                    <button
                                      type="button"
                                      disabled={me}
                                      title={me ? "You cannot deactivate yourself" : ""}
                                      onClick={() => handleSetActive(entry, false)}
                                      className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                                    >
                                      Deactivate
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSetActive(entry, true)}
                                      className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                                    >
                                      Activate
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan="4" className="px-4 py-8 text-center text-slate-500">No users configured</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="panel">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-600">Section 2</p>
                    <h3 className="mt-1 text-xl font-bold text-slate-900">Approval queue</h3>
                  </div>
                </div>

                <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex w-full max-w-md items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2">
                    <label className="text-sm font-medium text-slate-600">Search job no</label>
                    <input
                      type="text"
                      name="searchtext"
                      value={SearchText}
                      className="w-full border-0 bg-transparent text-slate-800 outline-none placeholder:text-slate-400"
                      placeholder="Enter job number"
                      onChange={(e) => setSearchText(e.target.value)}
                    ></input>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-2">
                      <label className="text-sm font-medium text-slate-600">Rows</label>
                      <select
                        value={pageSize}
                        onChange={(event) => setPageSize(Number(event.target.value))}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none"
                      >
                        {pageSizeOptions.map((option) => (
                          <option key={option} value={option}>{option}</option>
                        ))}
                      </select>
                    </div>
                    <button type="button" onClick={handleSubmit} className="primary-button sm:w-auto">Search</button>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchText("");
                        setPendingPage(1);
                        setApprovedPage(1);
                      }}
                      className="secondary-button sm:w-auto"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="mb-4 grid gap-3 md:grid-cols-3">
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-700">Pending</p>
                    <h4 className="mt-2 text-2xl font-bold text-slate-900">{filteredPendingDrafts.length}</h4>
                  </div>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-700">Approved</p>
                    <h4 className="mt-2 text-2xl font-bold text-slate-900">{filteredApprovedDrafts.length}</h4>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-100 p-4">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600">Visible</p>
                    <h4 className="mt-2 text-2xl font-bold text-slate-900">{paginatedPendingDrafts.length + paginatedApprovedDrafts.length}</h4>
                  </div>
                </div>

                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-sm text-slate-700">
                      <thead className="bg-slate-100 text-xs uppercase tracking-[0.15em] text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Job no</th>
                          <th className="px-4 py-3">Consignor</th>
                          <th className="px-4 py-3">Updated by</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedPendingDrafts.length ? (
                          paginatedPendingDrafts.map((draft) => (
                            <tr key={draft._id} className="border-t border-slate-200 hover:bg-slate-50">
                              <td className="px-4 py-3 font-semibold text-slate-900">{draft.JobNo}</td>
                              <td className="px-4 py-3">{draft.Consignor || "—"}</td>
                              <td className="px-4 py-3">{draft.lastEdited || "N/A"}</td>
                              <td className="px-4 py-3">
                                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-amber-700">
                                  {draft.status === "revision_requested" ? "Revision" : "Pending"}
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap justify-end gap-2">
                                  <button type="button" onClick={() => handleClick(draft)} className="primary-button !px-3 !py-2 text-xs">Review</button>
                                  <button type="button" onClick={() => handleApproveJob(draft)} className="secondary-button !px-3 !py-2 text-xs">Approve</button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const preferredRecipient = activeRevisionUsers.includes(draft.createdBy || draft.lastEdited)
                                        ? draft.createdBy || draft.lastEdited
                                        : activeRevisionUsers[0] || "";
                                      setRevisionDraft(draft);
                                      setRevisionComment(draft.revisionComment || "");
                                      setRevisionRecipient(preferredRecipient);
                                      setShowRevisionModal(true);
                                    }}
                                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                                  >
                                    Revise
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="5" className="px-4 py-8 text-center text-slate-500">No jobs waiting for review</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between">
                  <p className="text-sm text-slate-500">Page {pendingPage} of {totalPendingPages}</p>
                  <div className="flex gap-2">
                    <button type="button" disabled={pendingPage <= 1} onClick={() => setPendingPage((page) => Math.max(1, page - 1))} className="secondary-button !px-3 !py-2 text-xs disabled:opacity-50">Previous</button>
                    <button type="button" disabled={pendingPage >= totalPendingPages} onClick={() => setPendingPage((page) => Math.min(totalPendingPages, page + 1))} className="secondary-button !px-3 !py-2 text-xs disabled:opacity-50">Next</button>
                  </div>
                </div>
              </div>

              <div className="panel">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Recent approvals</p>
                    <h3 className="mt-1 text-xl font-bold text-slate-900">Approved jobs</h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-sm font-medium text-slate-600">Rows</label>
                    <select
                      value={pageSize}
                      onChange={(event) => setPageSize(Number(event.target.value))}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none"
                    >
                      {pageSizeOptions.map((option) => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-sm text-slate-700">
                      <thead className="bg-emerald-50 text-xs uppercase tracking-[0.15em] text-emerald-700">
                        <tr>
                          <th className="px-4 py-3">Job no</th>
                          <th className="px-4 py-3">Consignor</th>
                          <th className="px-4 py-3">Approved by</th>
                          <th className="px-4 py-3">Approved at</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedApprovedDrafts.length ? (
                          paginatedApprovedDrafts.map((draft) => (
                            <tr key={draft._id} className="border-t border-slate-200 hover:bg-emerald-50/40">
                              <td className="px-4 py-3 font-semibold text-slate-900">{draft.JobNo}</td>
                              <td className="px-4 py-3">{draft.Consignor || "—"}</td>
                              <td className="px-4 py-3">{draft.approvedBy || draft.lastEdited || "Admin"}</td>
                              <td className="px-4 py-3">{draft.approvedAt ? new Date(draft.approvedAt).toLocaleDateString() : "—"}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="4" className="px-4 py-8 text-center text-slate-500">No approved jobs yet</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between">
                  <p className="text-sm text-slate-500">Page {approvedPage} of {totalApprovedPages}</p>
                  <div className="flex gap-2">
                    <button type="button" disabled={approvedPage <= 1} onClick={() => setApprovedPage((page) => Math.max(1, page - 1))} className="secondary-button !px-3 !py-2 text-xs disabled:opacity-50">Previous</button>
                    <button type="button" disabled={approvedPage >= totalApprovedPages} onClick={() => setApprovedPage((page) => Math.min(totalApprovedPages, page + 1))} className="secondary-button !px-3 !py-2 text-xs disabled:opacity-50">Next</button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {showRevisionModal && revisionDraft && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Revision request</p>
                  <h3 className="mt-1 text-2xl font-bold text-slate-900">{revisionDraft.JobNo}</h3>
                </div>
                <button type="button" onClick={() => setShowRevisionModal(false)} className="secondary-button">Close</button>
              </div>

              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.15em] text-slate-500">Job summary</p>
                  <p className="mt-2 text-sm font-medium text-slate-800">{revisionDraft.Consignor || "No consignor"}</p>
                </div>

                <label className="block text-sm font-medium text-slate-700">
                  <span className="mb-2 block">Select active user</span>
                  <select
                    value={revisionRecipient}
                    onChange={(event) => setRevisionRecipient(event.target.value)}
                    className="input-field"
                    disabled={!activeRevisionUsers.length}
                  >
                    {!activeRevisionUsers.length ? (
                      <option value="">No active users available</option>
                    ) : (
                      <>
                        <option value="">Choose a recipient</option>
                        {activeRevisionUsers.map((email) => (
                          <option key={email} value={email}>{email}</option>
                        ))}
                      </>
                    )}
                  </select>
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  <span className="mb-2 block">Comments or suggestions</span>
                  <textarea
                    rows="5"
                    className="input-field min-h-[120px]"
                    value={revisionComment}
                    onChange={(e) => setRevisionComment(e.target.value)}
                    placeholder="Add reasons, missing details, or suggested edits for the user..."
                  />
                </label>

                <div className="flex justify-end gap-3">
                  <button type="button" onClick={() => {
                    setShowRevisionModal(false);
                    setRevisionRecipient("");
                  }} className="secondary-button">Cancel</button>
                  <button
                    type="button"
                    onClick={() => handleSendForRevision(revisionDraft)}
                    className="primary-button disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={!revisionRecipient || !activeRevisionUsers.includes(revisionRecipient)}
                  >
                    Send for revise
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {showApprovalModal && selectedApprovalJob && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="max-h-[90vh] w-full max-w-6xl overflow-y-auto rounded-3xl bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Job approval</p>
                  <h3 className="mt-1 text-2xl font-bold text-slate-900">{selectedApprovalJob.JobNo}</h3>
                </div>
                <button type="button" onClick={closeApprovalModal} className="secondary-button">Close</button>
              </div>

              <div className="p-6">
                <div className="mb-5 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      await handleApproveJob(selectedApprovalJob);
                      closeApprovalModal();
                    }}
                    className="secondary-button"
                  >
                    Approve job
                  </button>
                </div>

                <div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="mb-4 flex items-center justify-between">
                      <h4 className="text-lg font-bold text-slate-900">Review draft</h4>
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-amber-700">{selectedApprovalJob.status === "revision_requested" ? "Revision" : "Pending"}</span>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl bg-white p-3"><p className="text-[10px] uppercase tracking-[0.15em] text-slate-500">Consignor</p><p className="mt-1 font-medium text-slate-800">{selectedApprovalJob.Consignor || "—"}</p></div>
                      <div className="rounded-xl bg-white p-3"><p className="text-[10px] uppercase tracking-[0.15em] text-slate-500">Consignee</p><p className="mt-1 font-medium text-slate-800">{selectedApprovalJob.Consignee || "—"}</p></div>
                      <div className="rounded-xl bg-white p-3"><p className="text-[10px] uppercase tracking-[0.15em] text-slate-500">MTD No</p><p className="mt-1 font-medium text-slate-800">{selectedApprovalJob.MTDNo || "—"}</p></div>
                      <div className="rounded-xl bg-white p-3"><p className="text-[10px] uppercase tracking-[0.15em] text-slate-500">Shipment</p><p className="mt-1 font-medium text-slate-800">{selectedApprovalJob.ShipmentRef || "—"}</p></div>
                      <div className="rounded-xl bg-white p-3 sm:col-span-2"><p className="text-[10px] uppercase tracking-[0.15em] text-slate-500">Notify party</p><p className="mt-1 font-medium text-slate-800">{selectedApprovalJob.NotifyParty || "—"}</p></div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="overflow-hidden rounded border border-slate-300">
                      <ScaledBox pages={1 + sheetsOf(selectedApprovalJob).length}>
                        <JobPages
                          job={selectedApprovalJob}
                          template={getTemplate(selectedApprovalJob.templateId)}
                          signatureSrc={signatureSrc}
                          stampSrc={stampSrc}
                        />
                      </ScaledBox>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="panel max-w-md text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-amber-600">
          Access denied
        </p>
        <h3 className="mt-3 text-2xl font-bold text-slate-900">You are not authorized to access this page</h3>
      </div>
    </div>
  );
};

export default Admin;
