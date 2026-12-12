import { useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { MessageSquare, Eye, Send, RefreshCw, Search, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";
import { format } from "date-fns";
import { AdminErrorBanner, AdminPaginationBar } from "@/components/admin/AdminListStatus";

const PAGE_SIZE = 25;

const AdminInquiries = () => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedInquiry, setSelectedInquiry] = useState<any | null>(null);
  const [replyMessage, setReplyMessage] = useState("");
  const [replyNextStatus, setReplyNextStatus] = useState<"in_progress" | "resolved">("in_progress");
  const [sendingReply, setSendingReply] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);
  const { toast } = useToast();

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(0);
      setSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorMsg(null);

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = supabase
      .from("contact_inquiries")
      .select(
        "id, name, email, phone, subject, message, status, email_status, email_error, admin_notified_at, last_replied_at, last_reply_message, reply_count, created_at",
        { count: "exact" }
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (statusFilter !== "all") {
      query = query.eq("status", statusFilter);
    }

    if (search) {
      const safe = search.replace(/[%_,]/g, "");
      query = query.or(
        `name.ilike.%${safe}%,email.ilike.%${safe}%,subject.ilike.%${safe}%,message.ilike.%${safe}%`
      );
    }

    const { data, count, error } = await query;
    if (seq !== fetchSeqRef.current) return;

    if (error) {
      setErrorMsg(error.message);
      toast({ title: "Failed to load inquiries", description: error.message, variant: "destructive" });
    } else {
      setItems(data || []);
      setTotalCount(count || 0);
    }
    setLoading(false);
  }, [page, statusFilter, search, toast]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const updateStatus = async (id: string, status: string) => {
    const { error } = await supabase.from("contact_inquiries").update({ status }).eq("id", id);
    if (error) {
      toast({ title: "Update failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: `Marked as ${status.replace("_", " ")}` });
    fetchData();
  };

  const retryAlert = async (inquiryId: string) => {
    setRetryingId(inquiryId);
    const { data, error } = await supabase.functions.invoke("reply-contact-inquiry", {
      body: { action: "retry_admin_alert", inquiry_id: inquiryId },
    });
    setRetryingId(null);

    if (error || !data?.ok) {
      toast({
        title: "Alert Retry Failed",
        description: data?.error || error?.message || "Could not resend notification email.",
        variant: "destructive",
      });
    } else {
      toast({ title: "Admin Notification Sent" });
    }
    fetchData();
  };

  const handleSendReply = async () => {
    if (!selectedInquiry || !replyMessage.trim()) return;
    setSendingReply(true);
    const { data, error } = await supabase.functions.invoke("reply-contact-inquiry", {
      body: {
        action: "send_reply",
        inquiry_id: selectedInquiry.id,
        reply_message: replyMessage.trim(),
        next_status: replyNextStatus,
      },
    });
    setSendingReply(false);

    if (error || !data?.ok) {
      toast({
        title: "Reply Failed",
        description: data?.error || error?.message || "Could not dispatch reply email.",
        variant: "destructive",
      });
      return;
    }

    toast({ title: "Reply Sent", description: `Emailed ${selectedInquiry.email} via customercare@leafandkernel.com` });
    setReplyMessage("");
    setSelectedInquiry(null);
    fetchData();
  };

  const emailBadge = (i: any) => {
    const st = i.email_status || "pending";
    if (st === "sent") {
      return (
        <Badge variant="outline" className="text-[11px] bg-green-50 text-green-700 border-green-200 dark:bg-green-950/30 dark:text-green-300">
          <CheckCircle2 className="h-3 w-3 mr-1" /> Notified
        </Badge>
      );
    }
    if (st === "partial") {
      return (
        <Badge variant="outline" className="text-[11px] bg-amber-50 text-amber-800 border-amber-300">
          Partial
        </Badge>
      );
    }
    return (
      <div className="flex items-center gap-1">
        <Badge variant="destructive" className="text-[11px]" title={i.email_error || "Email not delivered"}>
          <AlertTriangle className="h-3 w-3 mr-1" /> {st === "failed" ? "Failed" : "Pending"}
        </Badge>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          disabled={retryingId === i.id}
          onClick={() => retryAlert(i.id)}
          title="Retry admin email alert"
        >
          <RefreshCw className={`h-3 w-3 ${retryingId === i.id ? "animate-spin" : ""}`} />
        </Button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <MessageSquare className="h-6 w-6 text-primary" />
          <h2 className="text-2xl font-heading font-bold text-foreground">Contact Inquiries</h2>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
          <div className="relative">
            <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
            <Input
              placeholder="Search name, email, subject..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-9 w-full sm:w-64 h-9"
            />
          </div>
          <Select
            value={statusFilter}
            onValueChange={(val) => {
              setPage(0);
              setStatusFilter(val);
            }}
          >
            <SelectTrigger className="w-full sm:w-40 h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="new">New</SelectItem>
              <SelectItem value="in_progress">In Progress</SelectItem>
              <SelectItem value="resolved">Resolved</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {errorMsg && <AdminErrorBanner message={errorMsg} onRetry={fetchData} />}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sender</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Alert Email</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">View / Reply</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    Loading inquiries...
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    No inquiries found
                  </TableCell>
                </TableRow>
              ) : (
                items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      <div className="font-medium text-sm">{i.name}</div>
                      <div className="text-xs text-muted-foreground">{i.email}</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-sm font-medium">{i.subject}</div>
                      <div className="text-xs text-muted-foreground max-w-xs truncate">{i.message}</div>
                      {Number(i.reply_count || 0) > 0 && (
                        <span className="text-[11px] text-secondary font-medium">
                          Replied ({i.reply_count}x)
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{emailBadge(i)}</TableCell>
                    <TableCell>
                      <Select value={i.status} onValueChange={(v) => updateStatus(i.id, v)}>
                        <SelectTrigger className="w-32 h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="new">New</SelectItem>
                          <SelectItem value="in_progress">In Progress</SelectItem>
                          <SelectItem value="resolved">Resolved</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap">
                      {format(new Date(i.created_at), "MMM dd, yyyy")}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setSelectedInquiry(i);
                          setReplyMessage("");
                          setReplyNextStatus("resolved");
                        }}
                        title="Read & reply"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AdminPaginationBar
        page={page}
        pageSize={PAGE_SIZE}
        totalCount={totalCount}
        onPageChange={setPage}
        loading={loading}
      />

      <Dialog open={Boolean(selectedInquiry)} onOpenChange={(open) => !open && setSelectedInquiry(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selectedInquiry?.subject || "Customer Inquiry"}</DialogTitle>
          </DialogHeader>
          {selectedInquiry && (
            <div className="space-y-4 text-sm">
              <div className="text-xs text-muted-foreground space-y-0.5">
                <div>
                  <strong>From:</strong> {selectedInquiry.name} ({selectedInquiry.email})
                </div>
                {selectedInquiry.phone && (
                  <div>
                    <strong>Phone:</strong> {selectedInquiry.phone}
                  </div>
                )}
                <div>
                  <strong>Submitted:</strong> {format(new Date(selectedInquiry.created_at), "PPP p")}
                </div>
                <div>
                  <strong>Notification Email Status:</strong> {selectedInquiry.email_status || "pending"}
                  {selectedInquiry.email_error ? ` (${selectedInquiry.email_error})` : ""}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-muted/50 border border-border whitespace-pre-line leading-relaxed">
                {selectedInquiry.message}
              </div>

              {selectedInquiry.last_reply_message && (
                <div className="p-3 rounded-lg bg-secondary/5 border border-secondary/20 text-xs space-y-1">
                  <div className="font-semibold text-secondary">
                    Last Staff Reply ({selectedInquiry.last_replied_at ? format(new Date(selectedInquiry.last_replied_at), "PPp") : ""})
                  </div>
                  <div className="whitespace-pre-line text-muted-foreground">
                    {selectedInquiry.last_reply_message}
                  </div>
                </div>
              )}

              <div className="border-t border-border pt-3 space-y-3">
                <Label htmlFor="inquiry-reply-body" className="text-xs font-semibold">
                  Reply via Gmail API (customercare@leafandkernel.com)
                </Label>
                <Textarea
                  id="inquiry-reply-body"
                  rows={4}
                  value={replyMessage}
                  onChange={(e) => setReplyMessage(e.target.value)}
                  placeholder={`Write your reply to ${selectedInquiry.name}...`}
                />
                <div className="flex items-center justify-between gap-2">
                  <Select value={replyNextStatus} onValueChange={(v: any) => setReplyNextStatus(v)}>
                    <SelectTrigger className="w-40 h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="in_progress">Set In Progress</SelectItem>
                      <SelectItem value="resolved">Mark Resolved</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSendReply}
                    disabled={sendingReply || !replyMessage.trim()}
                  >
                    {sendingReply ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Sending...
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5 mr-1.5" /> Send Reply
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminInquiries;
