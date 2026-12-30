using Microsoft.EntityFrameworkCore;
namespace HomeManager.Api;
public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options) {
 public DbSet<MealTemplate> MealTemplates => Set<MealTemplate>();
 public DbSet<ShoppingReceiptImport> ShoppingReceiptImports => Set<ShoppingReceiptImport>();
 public DbSet<User> Users=>Set<User>(); public DbSet<RefreshToken> RefreshTokens=>Set<RefreshToken>(); public DbSet<PasswordResetToken> PasswordResetTokens=>Set<PasswordResetToken>(); public DbSet<Home> Homes=>Set<Home>(); public DbSet<HomeMember> HomeMembers=>Set<HomeMember>(); public DbSet<HomeInvitation> HomeInvitations=>Set<HomeInvitation>(); public DbSet<TaskBoard> TaskBoards=>Set<TaskBoard>(); public DbSet<TaskItem> Tasks=>Set<TaskItem>(); public DbSet<TaskChecklistItem> TaskChecklistItems=>Set<TaskChecklistItem>(); public DbSet<CalendarEvent> Events=>Set<CalendarEvent>(); public DbSet<MealPlanEntry> Meals=>Set<MealPlanEntry>(); public DbSet<Recipe> Recipes=>Set<Recipe>(); public DbSet<RecipeIngredient> RecipeIngredients=>Set<RecipeIngredient>(); public DbSet<Product> Products=>Set<Product>(); public DbSet<InventoryBatch> InventoryBatches=>Set<InventoryBatch>(); public DbSet<InventoryMovement> InventoryMovements=>Set<InventoryMovement>(); public DbSet<ShoppingList> ShoppingLists=>Set<ShoppingList>(); public DbSet<ShoppingListItem> ShoppingListItems=>Set<ShoppingListItem>(); public DbSet<BudgetEntry> BudgetEntries=>Set<BudgetEntry>(); public DbSet<HouseholdIssue> HouseholdIssues=>Set<HouseholdIssue>(); public DbSet<IssueAttachment> IssueAttachments=>Set<IssueAttachment>(); public DbSet<SharedDocument> Documents=>Set<SharedDocument>(); public DbSet<DocumentPermission> DocumentPermissions=>Set<DocumentPermission>(); public DbSet<PushDevice> PushDevices=>Set<PushDevice>(); public DbSet<Reminder> Reminders=>Set<Reminder>();
 protected override void OnModelCreating(ModelBuilder b){
 b.Entity<MealTemplateEntry>().HasOne(entry => entry.Recipe).WithMany().HasForeignKey(entry => entry.RecipeId).OnDelete(DeleteBehavior.SetNull);
 b.Entity<Home>().HasOne<ShoppingList>().WithMany().HasForeignKey(home => home.UsualShoppingListId).OnDelete(DeleteBehavior.SetNull);
 b.Entity<User>().HasIndex(x=>x.Email).IsUnique(); b.Entity<RefreshToken>().HasIndex(x=>x.TokenHash).IsUnique(); b.Entity<RefreshToken>().HasIndex(x=>new{x.FamilyId,x.RevokedAt}); b.Entity<RefreshToken>().HasOne(x=>x.User).WithMany().HasForeignKey(x=>x.UserId).OnDelete(DeleteBehavior.Cascade); b.Entity<HomeMember>().HasKey(x=>new{x.HomeId,x.UserId}); b.Entity<HomeMember>().HasOne(x=>x.Home).WithMany(x=>x.Members).HasForeignKey(x=>x.HomeId); b.Entity<HomeMember>().HasOne(x=>x.User).WithMany().HasForeignKey(x=>x.UserId); b.Entity<HomeInvitation>().HasIndex(x=>x.Token).IsUnique(); b.Entity<TaskItem>().HasOne(x=>x.Board).WithMany(x=>x.Tasks).HasForeignKey(x=>x.BoardId).OnDelete(DeleteBehavior.SetNull); b.Entity<TaskBoard>().HasIndex(x=>new{x.HomeId,x.Name}); b.Entity<TaskChecklistItem>().HasOne(x=>x.Task).WithMany(x=>x.Checklist).HasForeignKey(x=>x.TaskId).OnDelete(DeleteBehavior.Cascade); b.Entity<TaskChecklistItem>().HasIndex(x=>new{x.TaskId,x.Position}); b.Entity<RecipeIngredient>().HasOne(x=>x.Recipe).WithMany(x=>x.Ingredients).HasForeignKey(x=>x.RecipeId).OnDelete(DeleteBehavior.Cascade); b.Entity<ShoppingListItem>().HasOne(x=>x.ShoppingList).WithMany(x=>x.Items).HasForeignKey(x=>x.ShoppingListId).OnDelete(DeleteBehavior.Cascade); b.Entity<BudgetEntry>().HasOne(x=>x.ShoppingListItem).WithOne().HasForeignKey<BudgetEntry>(x=>x.ShoppingListItemId).OnDelete(DeleteBehavior.SetNull); b.Entity<BudgetEntry>().HasIndex(x=>x.ShoppingListItemId).IsUnique(); b.Entity<BudgetEntry>().HasIndex(x=>new{x.HomeId,x.OccurredOn}); b.Entity<IssueAttachment>().HasOne(x=>x.Issue).WithMany(x=>x.Attachments).HasForeignKey(x=>x.IssueId).OnDelete(DeleteBehavior.Cascade); b.Entity<IssueAttachment>().HasIndex(x=>new{x.HomeId,x.IssueId}); b.Entity<DocumentPermission>().HasKey(x=>new{x.DocumentId,x.UserId}); b.Entity<DocumentPermission>().HasOne(x=>x.Document).WithMany(x=>x.Permissions).HasForeignKey(x=>x.DocumentId).OnDelete(DeleteBehavior.Cascade); b.Entity<DocumentPermission>().HasIndex(x=>new{x.HomeId,x.UserId}); b.Entity<Product>().HasIndex(x=>new{x.HomeId,x.Barcode}).IsUnique(); b.Entity<InventoryBatch>().HasOne(x=>x.Product).WithMany(x=>x.Batches).HasForeignKey(x=>x.ProductId).OnDelete(DeleteBehavior.Cascade); b.Entity<InventoryBatch>().HasIndex(x=>new{x.HomeId,x.IdempotencyKey}).IsUnique(); b.Entity<InventoryBatch>().HasIndex(x=>new{x.HomeId,x.ExpiresOn}); b.Entity<InventoryMovement>().HasIndex(x=>new{x.HomeId,x.IdempotencyKey}).IsUnique(); b.Entity<PushDevice>().HasIndex(x=>x.ExpoPushToken).IsUnique(); b.Entity<PushDevice>().HasIndex(x=>new{x.UserId,x.IsActive}); b.Entity<Reminder>().HasIndex(x=>new{x.HomeId,x.UserId,x.IdempotencyKey}).IsUnique(); b.Entity<Reminder>().HasIndex(x=>new{x.ScheduledAt,x.SentAt,x.CancelledAt}); foreach(var t in new[]{typeof(TaskBoard),typeof(TaskItem),typeof(CalendarEvent),typeof(MealPlanEntry),typeof(Recipe),typeof(Product),typeof(InventoryBatch),typeof(InventoryMovement),typeof(ShoppingList),typeof(BudgetEntry),typeof(HouseholdIssue),typeof(IssueAttachment),typeof(SharedDocument),typeof(Reminder)}) b.Entity(t).HasIndex("HomeId"); }
}
public class User{public Guid Id{get;set;}=Guid.NewGuid();public string Name{get;set;}="";public string Email{get;set;}="";public string PasswordHash{get;set;}="";public int TokenVersion{get;set;}}
public class RefreshToken{public Guid Id{get;set;}=Guid.NewGuid();public Guid UserId{get;set;}public User User{get;set;}=null!;public Guid FamilyId{get;set;}public string TokenHash{get;set;}="";public DateTimeOffset CreatedAt{get;set;}=DateTimeOffset.UtcNow;public DateTimeOffset ExpiresAt{get;set;}public DateTimeOffset? RevokedAt{get;set;}public string? ReplacedByTokenHash{get;set;}}
[Index(nameof(TokenHash), IsUnique = true)]
[Index(nameof(UserId), nameof(UsedAt))]
public class PasswordResetToken{public Guid Id{get;set;}=Guid.NewGuid();public Guid UserId{get;set;}public User User{get;set;}=null!;public string TokenHash{get;set;}="";public DateTimeOffset CreatedAt{get;set;}=DateTimeOffset.UtcNow;public DateTimeOffset ExpiresAt{get;set;}public DateTimeOffset? UsedAt{get;set;}}
public class Home
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string Name { get; set; } = "";
    public string TimeZone { get; set; } = "Europe/Madrid";
    public Guid? UsualShoppingListId { get; set; }
    public List<HomeMember> Members { get; set; } = [];
}
public class HomeMember{public Guid HomeId{get;set;}public Home Home{get;set;}=null!;public Guid UserId{get;set;}public User User{get;set;}=null!;public string Role{get;set;}="Member";}
public class HomeInvitation{public Guid Id{get;set;}=Guid.NewGuid();public Guid HomeId{get;set;}public string Email{get;set;}="";public string Token{get;set;}="";public DateTimeOffset ExpiresAt{get;set;}public DateTimeOffset? AcceptedAt{get;set;}}
public abstract class HomeEntity{public Guid Id{get;set;}=Guid.NewGuid();public Guid HomeId{get;set;}public Guid CreatedById{get;set;}public DateTimeOffset CreatedAt{get;set;}=DateTimeOffset.UtcNow;}
public class TaskBoard:HomeEntity{public string Name{get;set;}="";public string? Description{get;set;}public List<TaskItem> Tasks{get;set;}=[];}
[Index(nameof(HomeId), nameof(PreviousRoutineTaskId), IsUnique = true)]
public class TaskItem : HomeEntity
{
    public Guid? BoardId { get; set; }
    public TaskBoard? Board { get; set; }
    public string Title { get; set; } = "";
    public string? Description { get; set; }
    public DateTimeOffset? DueAt { get; set; }
    public string Priority { get; set; } = "Normal";
    public string Status { get; set; } = "Pending";
    public Guid? AssignedUserId { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public List<TaskChecklistItem> Checklist { get; set; } = [];
    public int? RepeatEveryDays { get; set; }
    public Guid[] RotationUserIds { get; set; } = [];
    public DateOnly? RoutineDate { get; set; }
    public TimeOnly? RoutineTime { get; set; }
    public Guid? PreviousRoutineTaskId { get; set; }
}
public class TaskChecklistItem{public Guid Id{get;set;}=Guid.NewGuid();public Guid TaskId{get;set;}public TaskItem Task{get;set;}=null!;public string Title{get;set;}="";public bool IsCompleted{get;set;}public int Position{get;set;}}
public class CalendarEvent:HomeEntity{public string Title{get;set;}="";public DateTimeOffset StartsAt{get;set;}public DateTimeOffset? EndsAt{get;set;}public bool IsPrivate{get;set;}}
[Index(nameof(HomeId), nameof(PlannedFor))]
[Index(nameof(HomeId), nameof(CreationKey), IsUnique = true)]
public class MealPlanEntry : HomeEntity
{
    public string Title { get; set; } = "";
    public string MealType { get; set; } = "Dinner";
    public DateOnly PlannedFor { get; set; }
    public Guid? RecipeId { get; set; }
    public int? Servings { get; set; }
    public Guid? CopiedFromMealId { get; set; }
    public DateTimeOffset? CookedAt { get; set; }
    public Guid? TemplateEntryId { get; set; }
    public string? CreationKey { get; set; }
}
[Index(nameof(HomeId), nameof(CreationKey), IsUnique = true)]
public class MealTemplate : HomeEntity
{
    public string Name { get; set; } = "";
    public string CreationKey { get; set; } = "";
    public List<MealTemplateEntry> Entries { get; set; } = [];
}
public class MealTemplateEntry
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid MealTemplateId { get; set; }
    public string Title { get; set; } = "";
    public string MealType { get; set; } = "";
    public int DayOffset { get; set; }
    public Guid? RecipeId { get; set; }
    public int? Servings { get; set; }
    public Recipe? Recipe { get; set; }
}
public class Recipe : HomeEntity
{
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public int Servings { get; set; } = 2;
    public int PreparationMinutes { get; set; }
    public int? KilocaloriesPerServing { get; set; }
    public string? Diet { get; set; }
    public List<RecipeIngredient> Ingredients { get; set; } = [];
}
public class RecipeIngredient{public Guid Id{get;set;}=Guid.NewGuid();public Guid RecipeId{get;set;}public Recipe Recipe{get;set;}=null!;public Guid? ProductId{get;set;}public string Name{get;set;}="";public decimal Quantity{get;set;}public string Unit{get;set;}="unidad";}
public class Product:HomeEntity{public string Name{get;set;}="";public string Category{get;set;}="Otros";public decimal Quantity{get;set;}public string Unit{get;set;}="unit";public decimal MinimumQuantity{get;set;}public string? Location{get;set;}public string? Barcode{get;set;}public List<InventoryBatch> Batches{get;set;}=[];}
public class InventoryBatch:HomeEntity{public Guid ProductId{get;set;}public Product Product{get;set;}=null!;public decimal Quantity{get;set;}public DateOnly ExpiresOn{get;set;}public string? LotCode{get;set;}public string? Location{get;set;}public string IdempotencyKey{get;set;}="";}
public class InventoryMovement:HomeEntity{public Guid ProductId{get;set;}public decimal QuantityDelta{get;set;}public decimal ResultingQuantity{get;set;}public string Reason{get;set;}="Adjustment";public string IdempotencyKey{get;set;}="";}
[Index(nameof(HomeId), nameof(CreationKey), IsUnique = true)]
public class ShoppingList : HomeEntity
{
    public string Name { get; set; } = "";
    public string? CreationKey { get; set; }
    public List<ShoppingListItem> Items { get; set; } = [];
}
public class ShoppingListItem{public Guid Id{get;set;}=Guid.NewGuid();public Guid ShoppingListId{get;set;}public ShoppingList ShoppingList{get;set;}=null!;public Guid? ProductId{get;set;}public string Name{get;set;}="";public string? Category{get;set;}public decimal Quantity{get;set;}=1;public string Unit{get;set;}="unidad";public bool IsPurchased{get;set;}public bool IsReceived{get;set;}public Guid AddedById{get;set;}public decimal? ActualPrice{get;set;}}
[Index(nameof(HomeId), nameof(CreationKey), IsUnique = true)]
public class ShoppingReceiptImport : HomeEntity
{
    public string CreationKey { get; set; } = "";
    public Guid ListId { get; set; }
    public Guid BudgetEntryId { get; set; }
    public decimal TotalPaid { get; set; }
}
public class BudgetEntry:HomeEntity{public string Type{get;set;}="Expense";public string Category{get;set;}="Otros gastos";public string Description{get;set;}="";public decimal Amount{get;set;}public DateOnly OccurredOn{get;set;}public string? Notes{get;set;}public Guid? ShoppingListItemId{get;set;}public ShoppingListItem? ShoppingListItem{get;set;}}
public class HouseholdIssue:HomeEntity{public string Title{get;set;}="";public string? Description{get;set;}public string? Location{get;set;}public string Priority{get;set;}="Normal";public string Status{get;set;}="Pending";public Guid? AssignedUserId{get;set;}public Guid? LinkedTaskId{get;set;}public DateTimeOffset? ResolvedAt{get;set;}public List<IssueAttachment> Attachments{get;set;}=[];}
public class IssueAttachment:HomeEntity{public Guid IssueId{get;set;}public HouseholdIssue Issue{get;set;}=null!;public string OriginalFileName{get;set;}="";public string StoredFileName{get;set;}="";public string ContentType{get;set;}="application/octet-stream";public long Size{get;set;}}
public class SharedDocument:HomeEntity{public string Title{get;set;}="";public string? Description{get;set;}public string OriginalFileName{get;set;}="";public string StoredFileName{get;set;}="";public string ContentType{get;set;}="application/octet-stream";public long Size{get;set;}public bool IsPrivate{get;set;}public List<DocumentPermission> Permissions{get;set;}=[];}
public class DocumentPermission{public Guid DocumentId{get;set;}public SharedDocument Document{get;set;}=null!;public Guid HomeId{get;set;}public Guid UserId{get;set;}}
public class PushDevice{public Guid Id{get;set;}=Guid.NewGuid();public Guid UserId{get;set;}public string ExpoPushToken{get;set;}="";public string Platform{get;set;}="";public bool IsActive{get;set;}=true;public DateTimeOffset UpdatedAt{get;set;}=DateTimeOffset.UtcNow;}
public class Reminder:HomeEntity{public Guid UserId{get;set;}public string TargetType{get;set;}="";public Guid TargetId{get;set;}public string Title{get;set;}="";public DateTimeOffset ScheduledAt{get;set;}public DateTimeOffset? SentAt{get;set;}public DateTimeOffset? CancelledAt{get;set;}public DateTimeOffset? LastAttemptAt{get;set;}public int DeliveryAttempts{get;set;}public string? LastError{get;set;}public string IdempotencyKey{get;set;}="";}
